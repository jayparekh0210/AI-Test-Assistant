import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSession,
  getRedirectUri,
  getSession,
  isAllowedRequestOrigin,
  isGitHubOAuthConfigured,
  renderOAuthCallbackHtml,
  saveSession,
  type SessionEntry,
} from './server/oauthHelpers.ts';
import {
  dispatchWorkflow,
  fetchGitHubUser,
  fetchPullRequestDetail,
  findPageObjectSamples,
  listRepoBranches,
  listRepoPullRequests,
  listRepoWorkflows,
  listUserRepos,
  listWorkflowRuns,
  listWorkflowRunsSince,
} from './server/githubService.ts';
import { runCicdAgentTurn } from './server/agentService.ts';
import { generatePageObject, streamPageObject } from './server/pageObjectService.ts';
import {
  buildRunsReport,
  generateReportAiSummary,
  getSinceIsoForRange,
} from './server/reportService.ts';
import {
  detectPerfFileSchema,
  generatePerfAiAnalysis,
  generatePerfComparisonAiAnalysis,
} from './server/perfService.ts';
import { reviewPullRequestWithAi } from './server/prReviewService.ts';
import type {
  ChatTurn,
  PerfComparisonData,
  PerfReportData,
  PerfSchemaDetection,
  PipelineDraft,
  ReportRange,
  RunsReportResponse,
} from './src/types.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPES = 'read:user repo workflow';

const app = express();
// Trust Nginx reverse proxy (X-Forwarded-Proto: https) so Secure cookies are emitted cleanly
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));
app.use(cookieParser());

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

interface AuthedRequest extends Request {
  ghSession?: SessionEntry;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  if (!session) {
    res.status(401).json({ error: 'Please sign in with GitHub first.' });
    return;
  }
  req.ghSession = session;
  next();
}

function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden request origin' });
    return;
  }
  next();
}

function sendGitHubError(res: Response, err: unknown, fallback: string): void {
  const e = err as { status?: number; message?: string };
  const status = e.status && e.status >= 400 && e.status < 500 ? e.status : 500;
  res.status(status).json({ error: e.message || fallback });
}

// ---------- GitHub OAuth 2.0 Endpoints ----------

app.get('/api/auth/url', (_req, res) => {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
  if (!clientId || !clientSecret) {
    res.status(400).json({
      error:
        'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings > Secrets.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPES,
    state,
  });
  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const errorDesc =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, errorDesc || error || 'Invalid OAuth state'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: process.env['GITHUB_CLIENT_ID']?.trim() || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET']?.trim() || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    const user = await fetchGitHubUser(tokenData.access_token);
    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSession(sessionId, tokenData.access_token, user);

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Unable to complete GitHub sign-in.'));
  }
});

app.get('/api/auth/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  res.json({
    connected: Boolean(session),
    oauthConfigured: isGitHubOAuthConfigured(),
    user: session?.user ?? null,
  });
});

app.post('/api/auth/logout', requireSameOrigin, (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSession(sid);
  res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ---------- GitHub REST API Proxy Routes ----------

app.get('/api/github/repos', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const forceRefresh = req.query['refresh'] === '1';
    const cacheScope = String(req.ghSession!.user.id);
    const repos = await listUserRepos(req.ghSession!.accessToken, cacheScope, forceRefresh);
    res.json({ repos });
  } catch (err) {
    sendGitHubError(res, err, 'Failed to load repositories from GitHub');
  }
});

app.get(
  '/api/github/repos/:owner/:repo/workflows',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const forceRefresh = req.query['refresh'] === '1';
      const cacheScope = String(req.ghSession!.user.id);
      const workflows = await listRepoWorkflows(
        req.ghSession!.accessToken,
        String(req.params['owner']),
        String(req.params['repo']),
        cacheScope,
        forceRefresh,
      );
      res.json({ workflows });
    } catch (err) {
      sendGitHubError(res, err, 'Failed to load workflows from GitHub');
    }
  },
);

app.get(
  '/api/github/repos/:owner/:repo/branches',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const forceRefresh = req.query['refresh'] === '1';
      const cacheScope = String(req.ghSession!.user.id);
      const branches = await listRepoBranches(
        req.ghSession!.accessToken,
        String(req.params['owner']),
        String(req.params['repo']),
        cacheScope,
        forceRefresh,
      );
      res.json({ branches });
    } catch (err) {
      sendGitHubError(res, err, 'Failed to load branches from GitHub');
    }
  },
);

app.get(
  '/api/github/repos/:owner/:repo/runs',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const perPage = Number(req.query['per_page'] || 15);
      const runs = await listWorkflowRuns(
        req.ghSession!.accessToken,
        String(req.params['owner']),
        String(req.params['repo']),
        perPage,
      );
      res.json({ runs });
    } catch (err) {
      sendGitHubError(res, err, 'Failed to load workflow runs from GitHub');
    }
  },
);

app.post(
  '/api/github/dispatch',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { repoFullName, workflowId, ref, inputs } = req.body as {
        repoFullName?: string;
        workflowId?: number | string;
        ref?: string;
        inputs?: Record<string, string>;
      };

      if (!repoFullName || !repoFullName.includes('/') || !workflowId || !ref) {
        res.status(400).json({
          error: 'repoFullName, workflowId, and branch ref are required to run a pipeline.',
        });
        return;
      }

      const [owner, repo] = repoFullName.split('/');
      await dispatchWorkflow(req.ghSession!.accessToken, {
        owner,
        repo,
        workflowId,
        ref,
        inputs,
      });

      res.status(200).json({
        ok: true,
        repoFullName,
        workflowId: Number(workflowId),
        ref,
        dispatchedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendGitHubError(res, err, 'Failed to trigger GitHub Actions workflow');
    }
  },
);

// ---------- Gemini CI/CD Agent Route ----------

app.post(
  '/api/agent/chat',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { message, history, draft } = req.body as {
        message?: string;
        history?: ChatTurn[];
        draft?: PipelineDraft;
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Please enter a message.' });
        return;
      }

      const token = req.ghSession!.accessToken;
      const cacheScope = String(req.ghSession!.user.id);
      const safeDraft: PipelineDraft = {
        repoFullName: draft?.repoFullName || null,
        workflowId: draft?.workflowId || null,
        workflowName: draft?.workflowName || null,
        workflowPath: draft?.workflowPath || null,
        branch: draft?.branch || null,
        inputs: draft?.inputs && typeof draft.inputs === 'object' ? draft.inputs : {},
        inputsConfirmed: Boolean(draft?.inputsConfirmed),
      };

      const repos = await listUserRepos(token, cacheScope, false);
      let workflows = [] as Awaited<ReturnType<typeof listRepoWorkflows>>;
      let branches = [] as Awaited<ReturnType<typeof listRepoBranches>>;

      if (safeDraft.repoFullName && safeDraft.repoFullName.includes('/')) {
        const [owner, repo] = safeDraft.repoFullName.split('/');
        [workflows, branches] = await Promise.all([
          listRepoWorkflows(token, owner, repo, cacheScope, false),
          listRepoBranches(token, owner, repo, cacheScope, false),
        ]);
      }

      const result = await runCicdAgentTurn({
        user: req.ghSession!.user,
        message: message.trim().slice(0, 2000),
        history: Array.isArray(history) ? history.slice(-6) : [],
        draft: safeDraft,
        repos,
        workflows,
        branches,
      });

      res.json(result);
    } catch (err) {
      console.error('CI/CD Agent error:', err);
      const e = err as { message?: string; status?: number };
      res.status(e.status && e.status >= 400 && e.status < 500 ? e.status : 500).json({
        error: e.message || 'The CI/CD Agent could not process that request.',
      });
    }
  },
);

// ---------- PageObject Expert Routes ----------

app.get(
  '/api/github/repos/:owner/:repo/page-samples',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const owner = String(req.params['owner']);
      const repo = String(req.params['repo']);
      const cacheScope = String(req.ghSession!.user.id);
      const repos = await listUserRepos(req.ghSession!.accessToken, cacheScope, false);
      const matched = repos.find(
        (r) => r.fullName.toLowerCase() === `${owner}/${repo}`.toLowerCase(),
      );
      const defaultBranch = matched?.defaultBranch || 'main';
      const samples = await findPageObjectSamples(
        req.ghSession!.accessToken,
        owner,
        repo,
        defaultBranch,
        cacheScope,
      );
      res.json({
        repoFullName: `${owner}/${repo}`,
        samplePaths: samples.map((s) => s.path),
      });
    } catch (err) {
      sendGitHubError(res, err, 'Failed to inspect repository style files');
    }
  },
);

app.post(
  '/api/pageobject/generate',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const {
        className,
        language,
        tool,
        html,
        extraInstructions,
        imageBase64,
        imageMimeType,
        repoFullName,
      } = req.body as {
        className?: string;
        language?: string;
        tool?: string;
        html?: string;
        extraInstructions?: string;
        imageBase64?: string;
        imageMimeType?: string;
        repoFullName?: string;
      };

      const cleanClassName = (className || '').trim();
      const cleanLanguage = (language || '').trim();
      const cleanTool = (tool || '').trim();
      const cleanHtml = typeof html === 'string' ? html : '';
      const hasImage = Boolean(imageBase64 && imageMimeType);

      if (!cleanClassName) {
        res.status(400).json({ error: 'Please enter a class name (for example, LoginPage).' });
        return;
      }
      if (!cleanLanguage || !cleanTool) {
        res.status(400).json({ error: 'Please select both a language and automation tool.' });
        return;
      }
      if (!cleanHtml.trim() && !hasImage) {
        res.status(400).json({
          error: 'Please paste an HTML snippet or attach a screenshot of the page.',
        });
        return;
      }

      let repoSamples: Awaited<ReturnType<typeof findPageObjectSamples>> = [];
      let validatedRepoName: string | undefined;

      if (repoFullName && repoFullName.includes('/')) {
        const cacheScope = String(req.ghSession!.user.id);
        const repos = await listUserRepos(req.ghSession!.accessToken, cacheScope, false);
        const matched = repos.find(
          (r) => r.fullName.toLowerCase() === repoFullName.trim().toLowerCase(),
        );
        if (matched) {
          validatedRepoName = matched.fullName;
          const [owner, repo] = matched.fullName.split('/');
          repoSamples = await findPageObjectSamples(
            req.ghSession!.accessToken,
            owner,
            repo,
            matched.defaultBranch,
            cacheScope,
          );
        }
      }

      const result = await generatePageObject({
        className: cleanClassName.slice(0, 120),
        language: cleanLanguage.slice(0, 40),
        tool: cleanTool.slice(0, 60),
        html: cleanHtml.slice(0, 60000),
        extraInstructions:
          typeof extraInstructions === 'string' ? extraInstructions.slice(0, 1000) : undefined,
        imageBase64: hasImage ? imageBase64 : undefined,
        imageMimeType: hasImage ? imageMimeType : undefined,
        repoFullName: validatedRepoName,
        repoSamples,
      });

      res.json(result);
    } catch (err) {
      console.error('PageObject Expert error:', err);
      const e = err as { message?: string; status?: number };
      res.status(e.status && e.status >= 400 && e.status < 500 ? e.status : 500).json({
        error: e.message || 'PageObject Expert could not generate the class.',
      });
    }
  },
);

app.post(
  '/api/pageobject/generate-stream',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    const {
      className,
      language,
      tool,
      html,
      extraInstructions,
      imageBase64,
      imageMimeType,
      repoFullName,
    } = req.body as {
      className?: string;
      language?: string;
      tool?: string;
      html?: string;
      extraInstructions?: string;
      imageBase64?: string;
      imageMimeType?: string;
      repoFullName?: string;
    };

    const cleanClassName = (className || '').trim();
    const cleanLanguage = (language || '').trim();
    const cleanTool = (tool || '').trim();
    const cleanHtml = typeof html === 'string' ? html : '';
    const hasImage = Boolean(imageBase64 && imageMimeType);

    if (!cleanClassName) {
      res.status(400).json({ error: 'Please enter a class name (for example, LoginPage).' });
      return;
    }
    if (!cleanLanguage || !cleanTool) {
      res.status(400).json({ error: 'Please select both a language and automation tool.' });
      return;
    }
    if (!cleanHtml.trim() && !hasImage) {
      res.status(400).json({
        error: 'Please paste an HTML snippet or attach a screenshot of the page.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: Record<string, unknown>) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      let repoSamples: Awaited<ReturnType<typeof findPageObjectSamples>> = [];
      let validatedRepoName: string | undefined;

      if (repoFullName && repoFullName.includes('/')) {
        const cacheScope = String(req.ghSession!.user.id);
        const repos = await listUserRepos(req.ghSession!.accessToken, cacheScope, false);
        const matched = repos.find(
          (r) => r.fullName.toLowerCase() === repoFullName.trim().toLowerCase(),
        );
        if (matched) {
          validatedRepoName = matched.fullName;
          const [owner, repo] = matched.fullName.split('/');
          repoSamples = await findPageObjectSamples(
            req.ghSession!.accessToken,
            owner,
            repo,
            matched.defaultBranch,
            cacheScope,
          );
        }
      }

      writeEvent({ type: 'status', text: 'Streaming code...' });

      const result = await streamPageObject(
        {
          className: cleanClassName.slice(0, 120),
          language: cleanLanguage.slice(0, 40),
          tool: cleanTool.slice(0, 60),
          html: cleanHtml.slice(0, 60000),
          extraInstructions:
            typeof extraInstructions === 'string'
              ? extraInstructions.slice(0, 1000)
              : undefined,
          imageBase64: hasImage ? imageBase64 : undefined,
          imageMimeType: hasImage ? imageMimeType : undefined,
          repoFullName: validatedRepoName,
          repoSamples,
        },
        (chunk) => {
          writeEvent({ type: 'delta', text: chunk });
        },
      );

      writeEvent({ type: 'done', result });
      res.end();
    } catch (err) {
      console.error('PageObject Expert stream error:', err);
      const e = err as { message?: string };
      writeEvent({
        type: 'error',
        error: e.message || 'PageObject Expert could not generate the class.',
      });
      res.end();
    }
  },
);

// ---------- Runs Dashboard Report Routes ----------

app.post(
  '/api/reports/runs',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { repoFullNames, range } = req.body as {
        repoFullNames?: string[];
        range?: string;
      };

      const allowedRanges: ReportRange[] = ['1d', '7d', '1m'];
      const safeRange: ReportRange = allowedRanges.includes(range as ReportRange)
        ? (range as ReportRange)
        : '7d';

      const requested = Array.isArray(repoFullNames)
        ? Array.from(
            new Set(
              repoFullNames
                .filter((r): r is string => typeof r === 'string' && r.includes('/'))
                .map((r) => r.trim()),
            ),
          ).slice(0, 10)
        : [];

      if (requested.length === 0) {
        res.status(400).json({ error: 'Select at least one repository to generate a report.' });
        return;
      }

      const token = req.ghSession!.accessToken;
      const sinceIso = getSinceIsoForRange(safeRange);
      const maxPages = safeRange === '1m' ? 2 : 1;

      const runsByRepo = new Map<string, Awaited<ReturnType<typeof listWorkflowRunsSince>>>();
      const errors: Array<{ repoFullName: string; message: string }> = [];

      await Promise.all(
        requested.map(async (repoFullName) => {
          const [owner, repo] = repoFullName.split('/');
          try {
            const runs = await listWorkflowRunsSince(token, owner, repo, sinceIso, maxPages);
            runsByRepo.set(repoFullName, runs);
          } catch (err) {
            const e = err as { message?: string };
            errors.push({
              repoFullName,
              message: e.message || 'Failed to load runs for this repository.',
            });
            runsByRepo.set(repoFullName, []);
          }
        }),
      );

      const report = buildRunsReport({
        range: safeRange,
        sinceIso,
        selectedRepos: requested,
        runsByRepo,
        errors,
      });

      res.json(report);
    } catch (err) {
      console.error('Report generation error:', err);
      const e = err as { message?: string };
      res.status(500).json({ error: e.message || 'Could not generate CI/CD report.' });
    }
  },
);

app.post(
  '/api/reports/summary',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { report } = req.body as { report?: RunsReportResponse };
      if (!report || !report.totals || !Array.isArray(report.byRepo)) {
        res.status(400).json({ error: 'Valid report data is required to generate an AI summary.' });
        return;
      }
      const summary = await generateReportAiSummary(report);
      res.json(summary);
    } catch (err) {
      console.error('Report AI summary error:', err);
      const e = err as { message?: string };
      res.status(500).json({ error: e.message || 'Could not generate AI summary.' });
    }
  },
);

// ---------- PerfTest Analyst Routes ----------

app.post(
  '/api/perf/detect-schema',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { fileName, sampleText } = req.body as {
        fileName?: string;
        sampleText?: string;
      };
      if (!sampleText || typeof sampleText !== 'string' || !sampleText.trim()) {
        res.status(400).json({ error: 'Uploaded file appears to be empty.' });
        return;
      }
      const schema = await detectPerfFileSchema(
        (fileName || 'results.jtl').slice(0, 120),
        sampleText.slice(0, 10000),
      );
      res.json(schema);
    } catch (err) {
      console.error('Perf schema detection error:', err);
      const e = err as { message?: string };
      res.status(500).json({ error: e.message || 'Failed to detect file schema.' });
    }
  },
);

app.post(
  '/api/perf/analyze',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { report, schema, targetSlaMs, isDefaultSla } = req.body as {
        report?: PerfReportData;
        schema?: PerfSchemaDetection;
        targetSlaMs?: number;
        isDefaultSla?: boolean;
      };
      if (!report || !report.totals || !schema) {
        res.status(400).json({ error: 'Report metrics and detected schema are required.' });
        return;
      }
      const safeSla =
        typeof targetSlaMs === 'number' && Number.isFinite(targetSlaMs) && targetSlaMs > 0
          ? targetSlaMs
          : undefined;
      const analysis = await generatePerfAiAnalysis(
        report,
        schema,
        safeSla,
        Boolean(isDefaultSla) || !safeSla,
      );
      res.json(analysis);
    } catch (err) {
      console.error('Perf AI analysis error:', err);
      const e = err as { message?: string };
      res.status(500).json({ error: e.message || 'Failed to generate AI performance summary.' });
    }
  },
);

app.post(
  '/api/perf/compare-analyze',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { baseline, candidate, comparison, targetSlaMs, isDefaultSla } = req.body as {
        baseline?: PerfReportData;
        candidate?: PerfReportData;
        comparison?: PerfComparisonData;
        targetSlaMs?: number;
        isDefaultSla?: boolean;
      };
      if (!baseline?.totals || !candidate?.totals || !comparison?.summary) {
        res.status(400).json({ error: 'Baseline, candidate, and comparison metrics are required.' });
        return;
      }
      const safeSla =
        typeof targetSlaMs === 'number' && Number.isFinite(targetSlaMs) && targetSlaMs > 0
          ? targetSlaMs
          : undefined;
      const analysis = await generatePerfComparisonAiAnalysis(
        baseline,
        candidate,
        comparison,
        safeSla,
        Boolean(isDefaultSla) || !safeSla,
      );
      res.json(analysis);
    } catch (err) {
      console.error('Perf comparison AI analysis error:', err);
      const e = err as { message?: string };
      res.status(500).json({ error: e.message || 'Failed to generate comparison summary.' });
    }
  },
);

// ---------- Pull Request Reviewer Routes ----------

app.get(
  '/api/github/repos/:owner/:repo/pulls',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const owner = String(req.params['owner'] || '');
      const repo = String(req.params['repo'] || '');
      const rawState = String(req.query['state'] || 'open');
      const state: 'open' | 'closed' | 'all' =
        rawState === 'closed' || rawState === 'all' ? rawState : 'open';
      const pulls = await listRepoPullRequests(req.ghSession!.accessToken, owner, repo, state);
      res.json({ pulls });
    } catch (err) {
      console.error('List PRs error:', err);
      const e = err as { status?: number; message?: string };
      res.status(e.status || 500).json({ error: e.message || 'Could not fetch pull requests.' });
    }
  },
);

app.get(
  '/api/github/repos/:owner/:repo/pulls/:number',
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const owner = String(req.params['owner'] || '');
      const repo = String(req.params['repo'] || '');
      const prNumber = Number(req.params['number']);
      if (!Number.isFinite(prNumber) || prNumber <= 0) {
        res.status(400).json({ error: 'Valid pull request number is required.' });
        return;
      }
      const detail = await fetchPullRequestDetail(
        req.ghSession!.accessToken,
        owner,
        repo,
        prNumber,
      );
      res.json(detail);
    } catch (err) {
      console.error('Fetch PR detail error:', err);
      const e = err as { status?: number; message?: string };
      res.status(e.status || 500).json({ error: e.message || 'Could not fetch pull request details.' });
    }
  },
);

app.post(
  '/api/pr/review',
  requireSameOrigin,
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const { repoFullName, prNumber } = req.body as {
        repoFullName?: string;
        prNumber?: number;
      };
      if (!repoFullName || !repoFullName.includes('/') || !prNumber) {
        res.status(400).json({ error: 'Repository name and pull request number are required.' });
        return;
      }
      const [owner, repo] = repoFullName.trim().split('/');
      // Always fetch authoritative PR diff & checks server-side using the authenticated user's token
      const detail = await fetchPullRequestDetail(
        req.ghSession!.accessToken,
        owner,
        repo,
        Number(prNumber),
      );
      const review = await reviewPullRequestWithAi(detail, `${owner}/${repo}`);
      res.json(review);
    } catch (err) {
      console.error('PR AI review error:', err);
      const e = err as { status?: number; message?: string };
      res.status(e.status || 500).json({ error: e.message || 'Could not generate PR review.' });
    }
  },
);

// ---------- Server Boot ----------

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Shipyard server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
