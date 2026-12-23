import { GoogleGenAI } from '@google/genai';
import type { PullRequestAiReview, PullRequestDetail } from '../src/types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 20000,
    },
  });
}

export async function reviewPullRequestWithAi(
  detail: PullRequestDetail,
  repoFullName: string,
): Promise<PullRequestAiReview> {
  const ai = getGeminiClient();

  const checksSummary =
    detail.checks.length > 0
      ? detail.checks
          .slice(0, 15)
          .map((c) => `${c.name}: ${c.conclusion || c.status}`)
          .join(', ')
      : 'None reported';

  // Prioritize CI/config/sensitive files first so they always fit in the prompt window
  const prioritizedFiles = [...detail.files].sort(
    (a, b) =>
      Number(b.isCiOrConfig || b.isSensitive) - Number(a.isCiOrConfig || a.isSensitive) ||
      b.changes - a.changes,
  );

  let budget = 18000;
  const diffSections: string[] = [];
  for (const f of prioritizedFiles.slice(0, 24)) {
    const header = `--- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions}${f.isCiOrConfig ? ', CI/CONFIG' : ''}${f.isTestFile ? ', TEST' : ''}) ---`;
    const patchSnippet = f.patch ? f.patch.slice(0, 1800) : '[binary or diff omitted]';
    const block = `${header}\n${patchSnippet}`;
    if (budget - block.length < 0 && diffSections.length > 0) break;
    diffSections.push(block);
    budget -= block.length;
  }

  const prompt = `Review this GitHub Pull Request from a QA and CI/CD engineering perspective. Use ONLY facts visible in the PR metadata, CI checks, and diff snippets below.

Repository: ${repoFullName}
PR #${detail.pr.number}: ${detail.pr.title}
Branches: ${detail.pr.headRef} → ${detail.pr.baseRef}
Author: @${detail.pr.userLogin} | State: ${detail.pr.merged ? 'merged' : detail.pr.state}${detail.pr.draft ? ' (draft)' : ''}
Stats: ${detail.pr.changedFiles ?? detail.files.length} files changed, +${detail.pr.additions ?? 0}/-${detail.pr.deletions ?? 0}
CI Checks: ${checksSummary}
Automated Risk Flags: ${detail.riskFlags.length > 0 ? detail.riskFlags.join('; ') : 'None'}

PR Description:
${detail.body || '(No description provided)'}

Changed Files & Diffs:
${diffSections.join('\n\n')}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction:
      'You are a principal QA & DevOps engineer reviewing a pull request. Rules:\n' +
      '1. Summarize what actually changed clearly and concisely.\n' +
      '2. Flag risky CI/CD or workflow changes (e.g., broadened permissions, unpinned actions, skipped/disabled tests or retries, removed approval gates, secrets exposed in logs/env, dependency bumps affecting test runners).\n' +
      '3. Flag concrete code/regression/security risks tied to exact filenames and diff lines.\n' +
      '4. List missing test coverage where behavior changed without test updates.\n' +
      '5. Produce a practical, concise QA verification checklist (3-6 concrete checks a QA engineer should execute before sign-off).\n' +
      '6. Never invent files, lines, or CI failures not present in the input.',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          riskLevel: {
            type: 'string',
            enum: ['Low', 'Moderate', 'High', 'Critical'],
          },
          verdict: {
            type: 'string',
            enum: ['Approve', 'Review Carefully', 'Changes Requested'],
          },
          summary: { type: 'string' },
          keyChanges: { type: 'array', items: { type: 'string' } },
          ciRisks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                workflowFile: { type: 'string' },
                changeSummary: { type: 'string' },
                risk: { type: 'string', enum: ['High', 'Medium', 'Low'] },
              },
              required: ['workflowFile', 'changeSummary', 'risk'],
            },
          },
          risks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
                category: { type: 'string' },
                file: { type: 'string' },
                issue: { type: 'string' },
                recommendation: { type: 'string' },
              },
              required: ['severity', 'category', 'file', 'issue', 'recommendation'],
            },
          },
          missingTests: { type: 'array', items: { type: 'string' } },
          qaChecklist: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'riskLevel',
          'verdict',
          'summary',
          'keyChanges',
          'ciRisks',
          'risks',
          'missingTests',
          'qaChecklist',
        ],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Could not generate pull request review.');
  }

  const parsed = JSON.parse(rawText) as Omit<PullRequestAiReview, 'generatedAt'>;
  return {
    riskLevel: parsed.riskLevel,
    verdict: parsed.verdict,
    summary: parsed.summary,
    keyChanges: Array.isArray(parsed.keyChanges) ? parsed.keyChanges.slice(0, 6) : [],
    ciRisks: Array.isArray(parsed.ciRisks) ? parsed.ciRisks.slice(0, 6) : [],
    risks: Array.isArray(parsed.risks) ? parsed.risks.slice(0, 8) : [],
    missingTests: Array.isArray(parsed.missingTests) ? parsed.missingTests.slice(0, 5) : [],
    qaChecklist: Array.isArray(parsed.qaChecklist) ? parsed.qaChecklist.slice(0, 7) : [],
    generatedAt: new Date().toISOString(),
  };
}
