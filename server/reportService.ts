import { GoogleGenAI } from '@google/genai';
import type {
  RepoReportGroup,
  ReportRange,
  ReportRunItem,
  ReportTimelinePoint,
  RunsReportAiSummary,
  RunsReportResponse,
  WorkflowReliabilityItem,
  WorkflowRunSummary,
} from '../src/types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 15000,
    },
  });
}

export function getSinceIsoForRange(range: ReportRange): string {
  const now = Date.now();
  const msMap: Record<ReportRange, number> = {
    '1d': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '1m': 30 * 24 * 60 * 60 * 1000,
  };
  return new Date(now - msMap[range]).toISOString();
}

function computeDurationSec(run: WorkflowRunSummary): number | null {
  if (run.status !== 'completed') return null;
  const startRaw = run.runStartedAt || run.createdAt;
  const startMs = new Date(startRaw).getTime();
  const endMs = new Date(run.updatedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
  const sec = Math.round((endMs - startMs) / 1000);
  // Filter absurd outliers (e.g. rerun timestamp skew > 6h)
  return sec <= 6 * 3600 ? sec : null;
}

function classifyRun(run: WorkflowRunSummary): 'succeeded' | 'failed' | 'running' | 'other' {
  if (
    run.status === 'queued' ||
    run.status === 'in_progress' ||
    run.status === 'requested' ||
    run.status === 'waiting' ||
    run.status === 'pending'
  ) {
    return 'running';
  }
  if (run.status === 'completed') {
    if (run.conclusion === 'success') return 'succeeded';
    if (
      run.conclusion === 'failure' ||
      run.conclusion === 'timed_out' ||
      run.conclusion === 'startup_failure' ||
      run.conclusion === 'action_required'
    ) {
      return 'failed';
    }
  }
  return 'other';
}

function avgDuration(items: ReportRunItem[]): number | null {
  const durations = items
    .map((i) => i.durationSec)
    .filter((d): d is number => typeof d === 'number' && d >= 0);
  if (durations.length === 0) return null;
  return Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
}

function successRate(succeeded: number, failed: number): number | null {
  const denom = succeeded + failed;
  if (denom === 0) return null;
  return Number(((succeeded / denom) * 100).toFixed(1));
}

function buildTimeline(
  allRuns: ReportRunItem[],
  range: ReportRange,
): ReportTimelinePoint[] {
  const now = new Date();
  const buckets = new Map<string, { label: string; succeeded: number; failed: number; other: number }>();

  if (range === '1d') {
    for (let i = 23; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 3600 * 1000);
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getUTCHours()}`;
      const label = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      buckets.set(key, { label, succeeded: 0, failed: 0, other: 0 });
    }
    for (const run of allRuns) {
      const d = new Date(run.createdAt);
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getUTCHours()}`;
      const bucket = buckets.get(key);
      if (!bucket) continue;
      const cls = classifyRun(run);
      if (cls === 'succeeded') bucket.succeeded += 1;
      else if (cls === 'failed') bucket.failed += 1;
      else bucket.other += 1;
    }
  } else {
    const days = range === '7d' ? 7 : 30;
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 86400 * 1000);
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
      const label = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
      buckets.set(key, { label, succeeded: 0, failed: 0, other: 0 });
    }
    for (const run of allRuns) {
      const d = new Date(run.createdAt);
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
      const bucket = buckets.get(key);
      if (!bucket) continue;
      const cls = classifyRun(run);
      if (cls === 'succeeded') bucket.succeeded += 1;
      else if (cls === 'failed') bucket.failed += 1;
      else bucket.other += 1;
    }
  }

  return Array.from(buckets.values()).map((b) => ({
    label: b.label,
    succeeded: b.succeeded,
    failed: b.failed,
    other: b.other,
    total: b.succeeded + b.failed + b.other,
  }));
}

export function buildRunsReport(params: {
  range: ReportRange;
  sinceIso: string;
  selectedRepos: string[];
  runsByRepo: Map<string, WorkflowRunSummary[]>;
  errors: Array<{ repoFullName: string; message: string }>;
}): RunsReportResponse {
  const byRepo: RepoReportGroup[] = [];
  const allRuns: ReportRunItem[] = [];
  const workflowMap = new Map<string, { repoFullName: string; workflowName: string; items: ReportRunItem[] }>();

  for (const repoFullName of params.selectedRepos) {
    const rawRuns = params.runsByRepo.get(repoFullName) || [];
    const items: ReportRunItem[] = rawRuns
      .map((r) => ({ ...r, durationSec: computeDurationSec(r) }))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    let succeeded = 0;
    let failed = 0;
    let running = 0;
    let other = 0;

    for (const item of items) {
      const cls = classifyRun(item);
      if (cls === 'succeeded') succeeded += 1;
      else if (cls === 'failed') failed += 1;
      else if (cls === 'running') running += 1;
      else other += 1;

      allRuns.push(item);

      const wfKey = `${repoFullName}::${item.name}`;
      let wfGroup = workflowMap.get(wfKey);
      if (!wfGroup) {
        wfGroup = { repoFullName, workflowName: item.name, items: [] };
        workflowMap.set(wfKey, wfGroup);
      }
      wfGroup.items.push(item);
    }

    byRepo.push({
      repoFullName,
      totalRuns: items.length,
      succeeded,
      failed,
      running,
      other,
      successRate: successRate(succeeded, failed),
      avgDurationSec: avgDuration(items),
      lastRunAt: items[0]?.createdAt ?? null,
      runs: items,
    });
  }

  byRepo.sort((a, b) => b.totalRuns - a.totalRuns || b.failed - a.failed);

  const byWorkflow: WorkflowReliabilityItem[] = Array.from(workflowMap.values())
    .map((wf) => {
      let succeeded = 0;
      let failed = 0;
      for (const item of wf.items) {
        const cls = classifyRun(item);
        if (cls === 'succeeded') succeeded += 1;
        else if (cls === 'failed') failed += 1;
      }
      return {
        repoFullName: wf.repoFullName,
        workflowName: wf.workflowName,
        totalRuns: wf.items.length,
        succeeded,
        failed,
        successRate: successRate(succeeded, failed),
        avgDurationSec: avgDuration(wf.items),
      };
    })
    .sort((a, b) => b.failed - a.failed || b.totalRuns - a.totalRuns)
    .slice(0, 15);

  const totalSucceeded = byRepo.reduce((s, r) => s + r.succeeded, 0);
  const totalFailed = byRepo.reduce((s, r) => s + r.failed, 0);
  const totalRunning = byRepo.reduce((s, r) => s + r.running, 0);
  const totalOther = byRepo.reduce((s, r) => s + r.other, 0);
  const mostImpacted = [...byRepo]
    .filter((r) => r.failed > 0)
    .sort((a, b) => b.failed - a.failed)[0];

  return {
    range: params.range,
    sinceIso: params.sinceIso,
    generatedAt: new Date().toISOString(),
    selectedRepos: params.selectedRepos,
    totals: {
      totalRuns: allRuns.length,
      succeeded: totalSucceeded,
      failed: totalFailed,
      running: totalRunning,
      other: totalOther,
      successRate: successRate(totalSucceeded, totalFailed),
      avgDurationSec: avgDuration(allRuns),
      reposWithRuns: byRepo.filter((r) => r.totalRuns > 0).length,
      mostImpactedRepo: mostImpacted ? mostImpacted.repoFullName : null,
    },
    byRepo,
    byWorkflow,
    timeline: buildTimeline(allRuns, params.range),
    errors: params.errors,
  };
}

export async function generateReportAiSummary(
  report: RunsReportResponse,
): Promise<RunsReportAiSummary> {
  const ai = getGeminiClient();

  const repoSummary = report.byRepo
    .map(
      (r) =>
        `${r.repoFullName}: total=${r.totalRuns}, pass=${r.succeeded}, fail=${r.failed}, running=${r.running}, rate=${r.successRate ?? 'n/a'}%, avgSec=${r.avgDurationSec ?? 'n/a'}`,
    )
    .join('\n');

  const wfSummary = report.byWorkflow
    .slice(0, 10)
    .map(
      (w) =>
        `${w.repoFullName} / ${w.workflowName}: total=${w.totalRuns}, pass=${w.succeeded}, fail=${w.failed}, rate=${w.successRate ?? 'n/a'}%, avgSec=${w.avgDurationSec ?? 'n/a'}`,
    )
    .join('\n');

  const recentFailures = report.byRepo
    .flatMap((r) =>
      r.runs
        .filter((run) => run.conclusion === 'failure' || run.conclusion === 'timed_out')
        .slice(0, 3)
        .map(
          (run) =>
            `${r.repoFullName} | ${run.name} #${run.runNumber} | branch=${run.headBranch} | trigger=${run.event} | conclusion=${run.conclusion}`,
        ),
    )
    .slice(0, 10)
    .join('\n');

  const rangeLabel =
    report.range === '1d' ? 'last 24 hours' : report.range === '7d' ? 'last 7 days' : 'last 30 days';

  const prompt = `Summarize this GitHub Actions CI/CD report for the ${rangeLabel}. Use ONLY the exact numbers provided below. Do not invent facts or percentages.

Totals:
runs=${report.totals.totalRuns}, succeeded=${report.totals.succeeded}, failed=${report.totals.failed}, running=${report.totals.running}, other=${report.totals.other}, successRate=${report.totals.successRate ?? 'n/a'}%, avgDurationSec=${report.totals.avgDurationSec ?? 'n/a'}

By Repository:
${repoSummary || 'No repositories'}

By Workflow:
${wfSummary || 'No workflows'}

Recent Failures:
${recentFailures || 'None'}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction:
      'You are an engineering manager writing a crisp, factual CI/CD reliability summary. Keep the headline to 1 short sentence, findings to 3 concise bullet strings with exact numbers, and recommendations to 2-3 actionable engineering steps.',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          findings: {
            type: 'array',
            items: { type: 'string' },
          },
          recommendations: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['headline', 'findings', 'recommendations'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('AI summary returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as {
    headline?: string;
    findings?: string[];
    recommendations?: string[];
  };

  return {
    headline: parsed.headline || 'CI/CD report summary generated.',
    findings: Array.isArray(parsed.findings) ? parsed.findings.slice(0, 5) : [],
    recommendations: Array.isArray(parsed.recommendations)
      ? parsed.recommendations.slice(0, 4)
      : [],
    generatedAt: new Date().toISOString(),
  };
}
