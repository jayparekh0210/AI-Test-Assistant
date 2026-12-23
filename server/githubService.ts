import YAML from 'yaml';
import type {
  BranchSummary,
  GitHubUser,
  PullRequestCheckRun,
  PullRequestDetail,
  PullRequestFileItem,
  PullRequestSummary,
  RepoSummary,
  WorkflowInputDef,
  WorkflowRunSummary,
  WorkflowSummary,
} from '../src/types.ts';

const GITHUB_API_BASE = 'https://api.github.com';
const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

const REPOS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DETAILS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const globalCache = globalThis as typeof globalThis & {
  __shipyardReposCache?: Map<string, CacheEntry<RepoSummary[]>>;
  __shipyardWorkflowsCache?: Map<string, CacheEntry<WorkflowSummary[]>>;
  __shipyardBranchesCache?: Map<string, CacheEntry<BranchSummary[]>>;
};

const reposCache: Map<string, CacheEntry<RepoSummary[]>> =
  (globalCache.__shipyardReposCache ??= new Map<string, CacheEntry<RepoSummary[]>>());
const workflowsCache: Map<string, CacheEntry<WorkflowSummary[]>> =
  (globalCache.__shipyardWorkflowsCache ??= new Map<string, CacheEntry<WorkflowSummary[]>>());
const branchesCache: Map<string, CacheEntry<BranchSummary[]>> =
  (globalCache.__shipyardBranchesCache ??= new Map<string, CacheEntry<BranchSummary[]>>());

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function setCached<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
): void {
  const now = Date.now();
  if (map.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of map.entries()) {
      if (v.expiresAt <= now) map.delete(k);
    }
    if (map.size >= MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest) map.delete(oldest);
    }
  }
  map.set(key, { value, expiresAt: now + ttlMs });
}

function assertSafeSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || !SAFE_SEGMENT.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

function assertSafeWorkflowPath(filePath: string): string {
  const normalized = filePath.replace(/^\/+/, '');
  if (
    !normalized.startsWith('.github/workflows/') ||
    normalized.includes('..') ||
    !/^[\w./-]+$/.test(normalized)
  ) {
    throw new Error('Invalid workflow file path');
  }
  return normalized;
}

async function githubRequest<T>(
  accessToken: string,
  endpoint: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T }> {
  const response = await fetch(`${GITHUB_API_BASE}${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Shipyard-CICD-Agent',
      ...(init.headers || {}),
    },
  });

  if (response.status === 204) {
    return { status: 204, data: undefined as T };
  }

  let body: unknown;
  const text = await response.text();
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }

  if (!response.ok) {
    const errMsg =
      typeof body === 'object' && body !== null && 'message' in body
        ? String((body as { message?: unknown }).message)
        : `GitHub API returned status ${response.status}`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  return { status: response.status, data: body as T };
}

export async function fetchGitHubUser(accessToken: string): Promise<GitHubUser> {
  interface RawUser {
    id: number;
    login: string;
    name: string | null;
    avatar_url: string;
    html_url: string;
    public_repos: number;
    total_private_repos?: number;
  }
  const { data } = await githubRequest<RawUser>(accessToken, '/user');
  return {
    id: data.id,
    login: data.login,
    name: data.name,
    avatarUrl: data.avatar_url,
    htmlUrl: data.html_url,
    publicRepos: data.public_repos,
    totalPrivateRepos: data.total_private_repos,
  };
}

export async function listUserRepos(
  accessToken: string,
  cacheScope?: string,
  forceRefresh = false,
): Promise<RepoSummary[]> {
  if (cacheScope && !forceRefresh) {
    const cached = getCached(reposCache, cacheScope);
    if (cached) return cached;
  }

  interface RawRepo {
    id: number;
    name: string;
    full_name: string;
    owner: { login: string };
    private: boolean;
    default_branch: string;
    description: string | null;
    language: string | null;
    updated_at: string;
    html_url: string;
  }
  const { data } = await githubRequest<RawRepo[]>(
    accessToken,
    '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member',
  );
  const mapped = data.map((r) => ({
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    owner: r.owner.login,
    private: r.private,
    defaultBranch: r.default_branch,
    description: r.description,
    language: r.language,
    updatedAt: r.updated_at,
    htmlUrl: r.html_url,
  }));

  if (cacheScope) {
    setCached(reposCache, cacheScope, mapped, REPOS_CACHE_TTL_MS);
  }
  return mapped;
}

export async function listRepoBranches(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  cacheScope?: string,
  forceRefresh = false,
): Promise<BranchSummary[]> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const cacheKey = cacheScope ? `${cacheScope}:${owner}/${repo}` : '';
  if (cacheKey && !forceRefresh) {
    const cached = getCached(branchesCache, cacheKey);
    if (cached) return cached;
  }

  interface RawBranch {
    name: string;
    protected: boolean;
    commit: { sha: string };
  }
  const { data } = await githubRequest<RawBranch[]>(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
  );
  const mapped = data.map((b) => ({
    name: b.name,
    protected: b.protected,
    sha: b.commit.sha.slice(0, 7),
  }));

  if (cacheKey) {
    setCached(branchesCache, cacheKey, mapped, DETAILS_CACHE_TTL_MS);
  }
  return mapped;
}

function parseWorkflowDispatchConfig(yamlText: string): {
  supportsDispatch: boolean;
  inputs: WorkflowInputDef[];
} {
  try {
    const parsed = YAML.parse(yamlText) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { supportsDispatch: false, inputs: [] };
    }
    const onBlock = parsed['on'] ?? parsed['true'];
    if (!onBlock) return { supportsDispatch: false, inputs: [] };

    if (typeof onBlock === 'string') {
      return {
        supportsDispatch: onBlock === 'workflow_dispatch',
        inputs: [],
      };
    }

    if (Array.isArray(onBlock)) {
      return {
        supportsDispatch: onBlock.includes('workflow_dispatch'),
        inputs: [],
      };
    }

    if (typeof onBlock === 'object') {
      const events = onBlock as Record<string, unknown>;
      if (!('workflow_dispatch' in events)) {
        return { supportsDispatch: false, inputs: [] };
      }
      const dispatchBlock = events['workflow_dispatch'];
      if (
        !dispatchBlock ||
        typeof dispatchBlock !== 'object' ||
        !('inputs' in dispatchBlock) ||
        !dispatchBlock.inputs ||
        typeof dispatchBlock.inputs !== 'object'
      ) {
        return { supportsDispatch: true, inputs: [] };
      }

      const rawInputs = dispatchBlock.inputs as Record<string, Record<string, unknown>>;
      const inputs: WorkflowInputDef[] = [];
      for (const [name, meta] of Object.entries(rawInputs)) {
        const def = meta && typeof meta === 'object' ? meta : {};
        const rawType = typeof def['type'] === 'string' ? def['type'] : 'string';
        const allowedTypes: WorkflowInputDef['type'][] = [
          'string',
          'boolean',
          'choice',
          'environment',
          'number',
        ];
        const type = allowedTypes.includes(rawType as WorkflowInputDef['type'])
          ? (rawType as WorkflowInputDef['type'])
          : 'string';
        const options = Array.isArray(def['options'])
          ? def['options'].map((opt) => String(opt))
          : undefined;
        inputs.push({
          name,
          description: typeof def['description'] === 'string' ? def['description'] : '',
          required: Boolean(def['required']),
          default:
            def['default'] !== undefined && def['default'] !== null
              ? String(def['default'])
              : undefined,
          type,
          options,
        });
      }
      return { supportsDispatch: true, inputs };
    }
  } catch {
    return { supportsDispatch: false, inputs: [] };
  }
  return { supportsDispatch: false, inputs: [] };
}

async function fetchWorkflowFileMeta(
  accessToken: string,
  owner: string,
  repo: string,
  workflowPath: string,
  ref?: string,
): Promise<{ supportsDispatch: boolean; inputs: WorkflowInputDef[] }> {
  try {
    const safePath = assertSafeWorkflowPath(workflowPath);
    const encodedPath = safePath.split('/').map(encodeURIComponent).join('/');
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    interface RawContent {
      content?: string;
      encoding?: string;
    }
    const { data } = await githubRequest<RawContent>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}${query}`,
    );
    if (!data?.content || data.encoding !== 'base64') {
      return { supportsDispatch: false, inputs: [] };
    }
    const yamlText = Buffer.from(data.content, 'base64').toString('utf8');
    return parseWorkflowDispatchConfig(yamlText);
  } catch {
    return { supportsDispatch: false, inputs: [] };
  }
}

export async function listRepoWorkflows(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  cacheScope?: string,
  forceRefresh = false,
): Promise<WorkflowSummary[]> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const cacheKey = cacheScope ? `${cacheScope}:${owner}/${repo}` : '';
  if (cacheKey && !forceRefresh) {
    const cached = getCached(workflowsCache, cacheKey);
    if (cached) return cached;
  }

  interface RawWorkflowsResponse {
    workflows: Array<{
      id: number;
      name: string;
      path: string;
      state: string;
      html_url: string;
    }>;
  }
  const { data } = await githubRequest<RawWorkflowsResponse>(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows?per_page=100`,
  );

  const workflows = data.workflows.filter((w) => w.state === 'active').slice(0, 20);
  const enriched = await Promise.all(
    workflows.map(async (wf) => {
      const meta = await fetchWorkflowFileMeta(accessToken, owner, repo, wf.path);
      return {
        id: wf.id,
        name: wf.name,
        path: wf.path,
        state: wf.state,
        htmlUrl: wf.html_url,
        supportsDispatch: meta.supportsDispatch,
        inputs: meta.inputs,
      };
    }),
  );

  const sorted = enriched.sort(
    (a, b) => Number(b.supportsDispatch) - Number(a.supportsDispatch),
  );

  if (cacheKey) {
    setCached(workflowsCache, cacheKey, sorted, DETAILS_CACHE_TTL_MS);
  }
  return sorted;
}

export async function dispatchWorkflow(
  accessToken: string,
  params: {
    owner: string;
    repo: string;
    workflowId: number | string;
    ref: string;
    inputs?: Record<string, string>;
  },
): Promise<void> {
  const owner = assertSafeSegment(params.owner, 'repository owner');
  const repo = assertSafeSegment(params.repo, 'repository name');
  const workflowId = String(params.workflowId).trim();
  if (!SAFE_SEGMENT.test(workflowId)) {
    throw new Error('Invalid workflow identifier');
  }
  const ref = params.ref.trim();
  if (!ref || ref.length > 255) {
    throw new Error('Invalid branch or tag reference');
  }

  const sanitizedInputs: Record<string, string> = {};
  if (params.inputs && typeof params.inputs === 'object') {
    for (const [k, v] of Object.entries(params.inputs)) {
      if (k.trim() && v !== undefined && v !== null && String(v) !== '') {
        sanitizedInputs[k.trim()] = String(v);
      }
    }
  }

  await githubRequest<void>(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref,
        ...(Object.keys(sanitizedInputs).length > 0 ? { inputs: sanitizedInputs } : {}),
      }),
    },
  );
}

export async function listWorkflowRuns(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  perPage = 15,
): Promise<WorkflowRunSummary[]> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const safeCount = Math.min(Math.max(Number(perPage) || 15, 1), 50);

  interface RawRunsResponse {
    workflow_runs: Array<{
      id: number;
      name: string;
      workflow_id: number;
      run_number: number;
      event: string;
      status: string;
      conclusion: string | null;
      head_branch: string;
      head_sha: string;
      html_url: string;
      actor?: { login: string; avatar_url: string };
      created_at: string;
      updated_at: string;
      run_started_at?: string | null;
    }>;
  }

  const { data } = await githubRequest<RawRunsResponse>(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=${safeCount}`,
  );

  return data.workflow_runs.map((run) => ({
    id: run.id,
    name: run.name || 'Workflow Run',
    workflowId: run.workflow_id,
    runNumber: run.run_number,
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    headBranch: run.head_branch,
    headSha: run.head_sha.slice(0, 7),
    htmlUrl: run.html_url,
    actorLogin: run.actor?.login || 'unknown',
    actorAvatarUrl: run.actor?.avatar_url || '',
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    runStartedAt: run.run_started_at || null,
    repoFullName: `${owner}/${repo}`,
  }));
}

export async function listWorkflowRunsSince(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  sinceIso: string,
  maxPages = 2,
): Promise<WorkflowRunSummary[]> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const sinceDate = new Date(sinceIso);
  const sinceMs = sinceDate.getTime();
  // GitHub search filter supports YYYY-MM-DD for created>=; we also filter precisely by timestamp below
  const dateOnly = Number.isNaN(sinceMs) ? '' : sinceDate.toISOString().slice(0, 10);

  interface RawRunsResponse {
    total_count?: number;
    workflow_runs: Array<{
      id: number;
      name: string;
      workflow_id: number;
      run_number: number;
      event: string;
      status: string;
      conclusion: string | null;
      head_branch: string;
      head_sha: string;
      html_url: string;
      actor?: { login: string; avatar_url: string };
      created_at: string;
      updated_at: string;
      run_started_at?: string | null;
    }>;
  }

  const collected: WorkflowRunSummary[] = [];
  const safeMaxPages = Math.min(Math.max(maxPages, 1), 3);

  for (let page = 1; page <= safeMaxPages; page += 1) {
    const query = new URLSearchParams({
      per_page: '100',
      page: String(page),
      ...(dateOnly ? { created: `>=${dateOnly}` } : {}),
    });
    const { data } = await githubRequest<RawRunsResponse>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?${query.toString()}`,
    );

    const rows = data.workflow_runs || [];
    for (const run of rows) {
      if (!Number.isNaN(sinceMs) && new Date(run.created_at).getTime() < sinceMs) {
        continue;
      }
      collected.push({
        id: run.id,
        name: run.name || 'Workflow Run',
        workflowId: run.workflow_id,
        runNumber: run.run_number,
        event: run.event,
        status: run.status,
        conclusion: run.conclusion,
        headBranch: run.head_branch,
        headSha: run.head_sha.slice(0, 7),
        htmlUrl: run.html_url,
        actorLogin: run.actor?.login || 'unknown',
        actorAvatarUrl: run.actor?.avatar_url || '',
        createdAt: run.created_at,
        updatedAt: run.updated_at,
        runStartedAt: run.run_started_at || null,
        repoFullName: `${owner}/${repo}`,
      });
    }

    if (rows.length < 100) break;
  }

  return collected;
}

const POM_SAMPLES_CACHE_TTL_MS = 15 * 60 * 1000;
const pomSamplesCache = new Map<string, CacheEntry<Array<{ path: string; content: string }>>>();

const CODE_EXTENSIONS = new Set(['.ts', '.js', '.mjs', '.java', '.py', '.cs', '.rb', '.kt']);

function scorePageObjectCandidate(filePath: string): number {
  const lower = filePath.toLowerCase();
  const extIdx = lower.lastIndexOf('.');
  if (extIdx === -1) return -1;
  const ext = lower.slice(extIdx);
  if (!CODE_EXTENSIONS.has(ext)) return -1;
  if (
    lower.includes('node_modules/') ||
    lower.includes('/dist/') ||
    lower.includes('/build/') ||
    lower.includes('/target/') ||
    lower.includes('.spec.') ||
    lower.includes('.test.') ||
    lower.includes('__pycache__')
  ) {
    return -1;
  }

  let score = 0;
  if (lower.includes('pageobject') || lower.includes('page_object') || lower.includes('page-object')) score += 6;
  if (lower.includes('/pages/') || lower.startsWith('pages/')) score += 5;
  if (lower.includes('/pom/') || lower.startsWith('pom/')) score += 5;
  if (/page\.(ts|js|java|py|cs|rb|kt)$/.test(lower)) score += 6;
  if (/page[-_]/.test(lower) || /[-_]page/.test(lower)) score += 4;
  if (lower.includes('playwright.config') || lower.includes('basepage') || lower.includes('base_page')) score += 3;
  if (lower.includes('locator') || lower.includes('selector') || lower.includes('screen')) score += 2;
  return score;
}

export async function findPageObjectSamples(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  defaultBranch: string,
  cacheScope?: string,
): Promise<Array<{ path: string; content: string }>> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const cacheKey = cacheScope ? `${cacheScope}:${owner}/${repo}` : '';
  if (cacheKey) {
    const cached = getCached(pomSamplesCache, cacheKey);
    if (cached) return cached;
  }

  interface RawTreeResponse {
    tree: Array<{ path: string; type: string; size?: number }>;
  }

  const branch = defaultBranch.trim() || 'main';
  let treeData: RawTreeResponse;
  try {
    const res = await githubRequest<RawTreeResponse>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    );
    treeData = res.data;
  } catch {
    return [];
  }

  const candidates = (treeData.tree || [])
    .filter((entry) => entry.type === 'blob' && (entry.size ?? 0) > 40 && (entry.size ?? 0) < 40000)
    .map((entry) => ({ path: entry.path, score: scorePageObjectCandidate(entry.path) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length)
    .slice(0, 2);

  // If no explicit page-object names matched, fall back to up to 1 source file for style hints
  const selectedPaths =
    candidates.length > 0
      ? candidates.map((c) => c.path)
      : (treeData.tree || [])
          .filter((entry) => {
            if (entry.type !== 'blob' || (entry.size ?? 0) < 40 || (entry.size ?? 0) > 25000) {
              return false;
            }
            const lower = entry.path.toLowerCase();
            if (lower.includes('node_modules/') || lower.includes('/dist/') || lower.includes('/build/')) {
              return false;
            }
            const extIdx = lower.lastIndexOf('.');
            return extIdx !== -1 && CODE_EXTENSIONS.has(lower.slice(extIdx));
          })
          .slice(0, 1)
          .map((e) => e.path);

  const samples: Array<{ path: string; content: string }> = [];
  await Promise.all(
    selectedPaths.map(async (filePath) => {
      if (filePath.includes('..')) return;
      try {
        const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
        const { data } = await githubRequest<{ content?: string; encoding?: string }>(
          accessToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        );
        if (data?.content && data.encoding === 'base64') {
          const decoded = Buffer.from(data.content, 'base64').toString('utf8').slice(0, 2400);
          if (decoded.trim()) {
            samples.push({ path: filePath, content: decoded });
          }
        }
      } catch {
        // Skip unreadable sample file cleanly
      }
    }),
  );

  // Keep deterministic order matching priority
  const ordered = selectedPaths
    .map((p) => samples.find((s) => s.path === p))
    .filter((s): s is { path: string; content: string } => Boolean(s));

  if (cacheKey) {
    setCached(pomSamplesCache, cacheKey, ordered, POM_SAMPLES_CACHE_TTL_MS);
  }
  return ordered;
}

// ---------- Pull Request Reviewer Helpers ----------

const CI_CONFIG_PATTERN =
  /^(\.github\/workflows\/|\.gitlab-ci|azure-pipelines|jenkinsfile|dockerfile|docker-compose|terraform\/|helm\/|k8s\/|playwright\.config|cypress\.config|jest\.config|vitest\.config|package\.json|package-lock\.json|pom\.xml|build\.gradle|requirements\.txt|pyproject\.toml)/i;

const TEST_FILE_PATTERN =
  /(\/tests?\/|\/__tests__\/|\/specs?\/|\/e2e\/|\.(test|spec)\.[a-z0-9]+$|Test\.(java|kt|cs|py)$|_test\.(go|py|rb|ts|js)$)/i;

const SENSITIVE_FILE_PATTERN =
  /(\.env|secret|credential|auth|oauth|security|permission|token|key|dockerfile|workflows\/)/i;

export async function listRepoPullRequests(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  state: 'open' | 'closed' | 'all' = 'open',
): Promise<PullRequestSummary[]> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const safeState = state === 'closed' || state === 'all' ? state : 'open';

  interface RawPr {
    number: number;
    title: string;
    state: 'open' | 'closed';
    merged_at: string | null;
    draft?: boolean;
    user: { login: string; avatar_url: string } | null;
    head: { ref: string; sha: string };
    base: { ref: string };
    html_url: string;
    created_at: string;
    updated_at: string;
  }

  const { data } = await githubRequest<RawPr[]>(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${safeState}&sort=updated&direction=desc&per_page=30`,
  );

  return (data || []).map((pr) => ({
    number: pr.number,
    title: pr.title,
    state: pr.state,
    merged: Boolean(pr.merged_at),
    draft: Boolean(pr.draft),
    userLogin: pr.user?.login || 'unknown',
    userAvatarUrl: pr.user?.avatar_url || '',
    headRef: pr.head.ref,
    headSha: pr.head.sha,
    baseRef: pr.base.ref,
    htmlUrl: pr.html_url,
    createdAt: pr.created_at,
    updatedAt: pr.updated_at,
  }));
}

export async function fetchPullRequestDetail(
  accessToken: string,
  ownerRaw: string,
  repoRaw: string,
  prNumber: number,
): Promise<PullRequestDetail> {
  const owner = assertSafeSegment(ownerRaw, 'repository owner');
  const repo = assertSafeSegment(repoRaw, 'repository name');
  const safeNum = Math.floor(Number(prNumber));
  if (!Number.isFinite(safeNum) || safeNum <= 0) {
    throw new Error('Invalid pull request number');
  }

  interface RawPrDetail {
    number: number;
    title: string;
    body: string | null;
    state: 'open' | 'closed';
    merged: boolean;
    draft?: boolean;
    user: { login: string; avatar_url: string } | null;
    head: { ref: string; sha: string };
    base: { ref: string };
    html_url: string;
    created_at: string;
    updated_at: string;
    additions: number;
    deletions: number;
    changed_files: number;
  }

  interface RawPrFile {
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    changes: number;
    patch?: string;
  }

  interface RawCheckRuns {
    check_runs?: Array<{
      name: string;
      status: string;
      conclusion: string | null;
      html_url: string | null;
    }>;
  }

  const [prRes, filesRes] = await Promise.all([
    githubRequest<RawPrDetail>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${safeNum}`,
    ),
    githubRequest<RawPrFile[]>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${safeNum}/files?per_page=40`,
    ),
  ]);

  const rawPr = prRes.data;

  // Check runs are optional (may return 403 on restricted org tokens)
  let checks: PullRequestCheckRun[] = [];
  try {
    const checkRes = await githubRequest<RawCheckRuns>(
      accessToken,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(rawPr.head.sha)}/check-runs?per_page=30`,
    );
    checks = (checkRes.data.check_runs || []).map((c) => ({
      name: c.name,
      status: c.status,
      conclusion: c.conclusion,
      htmlUrl: c.html_url || rawPr.html_url,
    }));
  } catch {
    checks = [];
  }

  const files: PullRequestFileItem[] = (filesRes.data || []).map((f) => {
    const lower = f.filename.toLowerCase();
    const isCiOrConfig = CI_CONFIG_PATTERN.test(f.filename) || CI_CONFIG_PATTERN.test(lower);
    const isTestFile = TEST_FILE_PATTERN.test(f.filename);
    const isSensitive = SENSITIVE_FILE_PATTERN.test(lower);
    return {
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      changes: f.changes,
      patch: (f.patch || '').slice(0, 2600),
      isCiOrConfig,
      isTestFile,
      isSensitive,
    };
  });

  // Deterministic QA & CI risk flags
  const riskFlags: string[] = [];
  const workflowFiles = files.filter((f) => f.filename.toLowerCase().includes('.github/workflows/'));
  if (workflowFiles.length > 0) {
    riskFlags.push(
      `Modifies ${workflowFiles.length} GitHub Actions workflow file${workflowFiles.length === 1 ? '' : 's'}`,
    );
  }
  const otherCiFiles = files.filter(
    (f) => f.isCiOrConfig && !f.filename.toLowerCase().includes('.github/workflows/'),
  );
  if (otherCiFiles.length > 0) {
    riskFlags.push(
      `Updates ${otherCiFiles.length} CI/build/config file${otherCiFiles.length === 1 ? '' : 's'}`,
    );
  }
  const codeFiles = files.filter((f) => !f.isTestFile && !f.filename.endsWith('.md'));
  const testFiles = files.filter((f) => f.isTestFile);
  if (codeFiles.length > 0 && testFiles.length === 0) {
    riskFlags.push('Source or config changes have no matching test file updates');
  }
  const totalDiff = rawPr.additions + rawPr.deletions;
  if (totalDiff >= 400 || rawPr.changed_files >= 15) {
    riskFlags.push(`Large PR (${rawPr.changed_files} files, +${rawPr.additions}/-${rawPr.deletions})`);
  }
  const failedChecks = checks.filter(
    (c) => c.conclusion === 'failure' || c.conclusion === 'timed_out' || c.conclusion === 'cancelled',
  );
  if (failedChecks.length > 0) {
    riskFlags.push(
      `${failedChecks.length} CI check${failedChecks.length === 1 ? '' : 's'} failing or cancelled`,
    );
  }
  const hasSecretLikeAddition = files.some((f) =>
    /^\+.*(api[_-]?key|secret|password|private[_-]?key|token)\s*[:=]/im.test(f.patch),
  );
  if (hasSecretLikeAddition) {
    riskFlags.push('Added line matches a credential or secret assignment pattern');
  }

  return {
    pr: {
      number: rawPr.number,
      title: rawPr.title,
      state: rawPr.state,
      merged: Boolean(rawPr.merged),
      draft: Boolean(rawPr.draft),
      userLogin: rawPr.user?.login || 'unknown',
      userAvatarUrl: rawPr.user?.avatar_url || '',
      headRef: rawPr.head.ref,
      headSha: rawPr.head.sha,
      baseRef: rawPr.base.ref,
      htmlUrl: rawPr.html_url,
      createdAt: rawPr.created_at,
      updatedAt: rawPr.updated_at,
      additions: rawPr.additions,
      deletions: rawPr.deletions,
      changedFiles: rawPr.changed_files,
    },
    body: (rawPr.body || '').slice(0, 3000),
    files,
    checks,
    riskFlags,
    truncatedFiles: rawPr.changed_files > files.length,
  };
}


