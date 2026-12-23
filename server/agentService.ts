import { GoogleGenAI } from '@google/genai';
import type {
  AgentChatResponse,
  BranchSummary,
  ChatTurn,
  ElicitationKind,
  GitHubUser,
  PipelineDraft,
  RepoSummary,
  WorkflowSummary,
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
      timeout: 12000,
    },
  });
}

interface AgentDecisionSchema {
  isCiCdRelated: boolean;
  reply: string;
  repoFullName: string;
  workflowId: number;
  branch: string;
  inputsJson: string;
  inputsConfirmed: boolean;
  userConfirmedDispatch: boolean;
}

export interface AgentTurnContext {
  user: GitHubUser;
  message: string;
  history: ChatTurn[];
  draft: PipelineDraft;
  repos: RepoSummary[];
  workflows: WorkflowSummary[];
  branches: BranchSummary[];
}

function buildSystemInstruction(ctx: AgentTurnContext): string {
  const repoNames = ctx.repos.slice(0, 40).map((r) => r.fullName).join(', ');

  const workflowLines = ctx.workflows
    .map((w) => {
      const inputs = w.inputs
        .map(
          (i) =>
            `${i.name}:${i.type}${i.required ? '*' : ''}${
              i.default !== undefined ? `=${i.default}` : ''
            }`,
        )
        .join(',');
      return `${w.id}|${w.name}|dispatch=${w.supportsDispatch}|inputs=[${inputs}]`;
    })
    .join('\n');

  const branchNames = ctx.branches.slice(0, 30).map((b) => b.name).join(', ');

  return `You are TestBench's CI/CD Agent. ONLY answer questions about running GitHub Actions pipelines, workflows, repositories, branches, workflow inputs, or CI/CD runs.

GitHub user (already authenticated — never ask for login/token/username): @${ctx.user.login}
Current draft: repo="${ctx.draft.repoFullName || ''}", workflowId=${ctx.draft.workflowId || 0}, branch="${ctx.draft.branch || ''}", inputs=${JSON.stringify(ctx.draft.inputs)}, inputsConfirmed=${ctx.draft.inputsConfirmed}

Repositories: ${repoNames || 'none'}
Workflows (${ctx.draft.repoFullName || 'no repo selected'}):
${workflowLines || 'none'}
Branches (${ctx.draft.repoFullName || 'no repo selected'}): ${branchNames || 'none'}

Rules:
1. Scope check: If the message is NOT related to CI/CD, GitHub Actions, pipelines, workflows, repositories, branches, deployments, or runs (e.g., general trivia, jokes, weather, unrelated coding), set isCiCdRelated=false and reply in 1 polite sentence saying you only handle CI/CD pipeline runs and asking if they want to run a workflow.
2. Otherwise set isCiCdRelated=true. Extract any matching repo, workflowId, branch, and workflow inputs mentioned in the message. Use exact values from the lists above. Use "" for unset strings and 0 for unset workflowId.
3. Preserve existing draft values unless the user changes them. Changing repo clears workflow/branch/inputs.
4. Reply in 1 short sentence asking strictly for the NEXT missing field (repo -> workflow -> branch -> inputs -> confirmation).
5. Set inputsConfirmed=true if inputs were provided/confirmed or the workflow has no inputs.
6. Set userConfirmedDispatch=true ONLY if repo, dispatch-enabled workflow, branch, and required inputs are complete AND the user explicitly confirmed running now (e.g., "yes", "run it", "confirm", "go ahead").`;
}

function determineNextElicitation(
  draft: PipelineDraft,
  selectedWorkflow: WorkflowSummary | undefined,
  workflows: WorkflowSummary[],
): { elicitation: ElicitationKind; missingFields: string[] } {
  if (!draft.repoFullName) {
    return { elicitation: 'repo', missingFields: ['repository'] };
  }
  if (!draft.workflowId || !selectedWorkflow) {
    if (workflows.length > 0 && workflows.every((w) => !w.supportsDispatch)) {
      return { elicitation: 'workflow', missingFields: ['workflow (dispatch trigger required)'] };
    }
    return { elicitation: 'workflow', missingFields: ['workflow'] };
  }
  if (!selectedWorkflow.supportsDispatch) {
    return { elicitation: 'workflow', missingFields: ['workflow_dispatch support'] };
  }
  if (!draft.branch) {
    return { elicitation: 'branch', missingFields: ['branch'] };
  }

  const missingRequiredInputs = selectedWorkflow.inputs.filter(
    (inp) => inp.required && !draft.inputs[inp.name]?.trim(),
  );
  if (missingRequiredInputs.length > 0) {
    return {
      elicitation: 'inputs',
      missingFields: missingRequiredInputs.map((i) => i.name),
    };
  }
  if (selectedWorkflow.inputs.length > 0 && !draft.inputsConfirmed) {
    return { elicitation: 'inputs', missingFields: [] };
  }

  return { elicitation: 'confirm', missingFields: [] };
}

export async function runCicdAgentTurn(
  ctx: AgentTurnContext,
): Promise<AgentChatResponse> {
  const ai = getGeminiClient();

  const transcript = ctx.history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'User' : 'Agent'}: ${m.text}`)
    .join('\n');

  const inputPrompt = `${
    transcript ? `Recent turns:\n${transcript}\n\n` : ''
  }User message: ${ctx.message}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction: buildSystemInstruction(ctx),
    input: inputPrompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          isCiCdRelated: {
            type: 'boolean',
            description: 'True only if the message relates to CI/CD, GitHub Actions, pipelines, repos, workflows, branches, or runs.',
          },
          reply: {
            type: 'string',
            description: 'Short 1-sentence reply.',
          },
          repoFullName: {
            type: 'string',
            description: 'Exact owner/repo from list, or empty string if unset.',
          },
          workflowId: {
            type: 'integer',
            description: 'Exact numeric workflow ID from list, or 0 if unset.',
          },
          branch: {
            type: 'string',
            description: 'Branch or tag name, or empty string if unset.',
          },
          inputsJson: {
            type: 'string',
            description: 'JSON object string of workflow inputs, e.g. "{}"',
          },
          inputsConfirmed: {
            type: 'boolean',
            description: 'True if inputs are confirmed or workflow has no inputs.',
          },
          userConfirmedDispatch: {
            type: 'boolean',
            description: 'True only when all required fields are ready and user explicitly confirms running now.',
          },
        },
        required: [
          'isCiCdRelated',
          'reply',
          'repoFullName',
          'workflowId',
          'branch',
          'inputsJson',
          'inputsConfirmed',
          'userConfirmedDispatch',
        ],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The AI agent returned an empty response. Please try again.');
  }

  let parsed: AgentDecisionSchema;
  try {
    parsed = JSON.parse(rawText) as AgentDecisionSchema;
  } catch {
    throw new Error('Could not parse the AI agent response. Please try again.');
  }

  // Strictly refuse off-topic questions without disturbing the current pipeline draft
  if (!parsed.isCiCdRelated) {
    return {
      reply:
        parsed.reply ||
        'I only help with CI/CD pipelines and GitHub Actions runs. Tell me which pipeline you want to run to get started.',
      draft: ctx.draft,
      elicitation: 'none',
      shouldDispatch: false,
      missingFields: [],
    };
  }

  // Reconcile extracted repo against real user repositories
  const candidateRepo = parsed.repoFullName?.trim() || '';
  const validRepo = candidateRepo
    ? ctx.repos.find((r) => r.fullName.toLowerCase() === candidateRepo.toLowerCase()) ||
      ctx.repos.find((r) => r.name.toLowerCase() === candidateRepo.toLowerCase())
    : undefined;
  const nextRepoFullName = validRepo ? validRepo.fullName : ctx.draft.repoFullName;
  const repoChanged = nextRepoFullName !== ctx.draft.repoFullName;

  let nextDraft: PipelineDraft;
  let selectedWorkflow: WorkflowSummary | undefined;

  if (repoChanged) {
    nextDraft = {
      repoFullName: nextRepoFullName,
      workflowId: null,
      workflowName: null,
      workflowPath: null,
      branch: null,
      inputs: {},
      inputsConfirmed: false,
    };
  } else {
    const candidateWfId = parsed.workflowId > 0 ? parsed.workflowId : null;
    selectedWorkflow = candidateWfId
      ? ctx.workflows.find((w) => w.id === candidateWfId)
      : ctx.draft.workflowId
        ? ctx.workflows.find((w) => w.id === ctx.draft.workflowId)
        : undefined;

    const workflowChanged =
      (selectedWorkflow?.id ?? null) !== (ctx.draft.workflowId ?? null);

    let mergedInputs: Record<string, string> = workflowChanged
      ? {}
      : { ...ctx.draft.inputs };
    try {
      const candidateInputs = JSON.parse(parsed.inputsJson || '{}') as Record<
        string,
        unknown
      >;
      if (candidateInputs && typeof candidateInputs === 'object') {
        for (const [k, v] of Object.entries(candidateInputs)) {
          if (v !== undefined && v !== null && String(v).trim() !== '') {
            mergedInputs[k] = String(v);
          }
        }
      }
    } catch {
      // Keep existing merged inputs if model returned malformed JSON
    }

    if (selectedWorkflow) {
      for (const inp of selectedWorkflow.inputs) {
        if (mergedInputs[inp.name] === undefined && inp.default !== undefined) {
          mergedInputs[inp.name] = inp.default;
        }
      }
    }

    const candidateBranch = parsed.branch?.trim() || '';
    const validBranch = candidateBranch
      ? ctx.branches.find((b) => b.name === candidateBranch)?.name ?? candidateBranch
      : ctx.draft.branch;

    nextDraft = {
      repoFullName: nextRepoFullName,
      workflowId: selectedWorkflow?.id ?? null,
      workflowName: selectedWorkflow?.name ?? null,
      workflowPath: selectedWorkflow?.path ?? null,
      branch: validBranch,
      inputs: mergedInputs,
      inputsConfirmed:
        selectedWorkflow && selectedWorkflow.inputs.length === 0
          ? true
          : workflowChanged
            ? false
            : Boolean(parsed.inputsConfirmed || ctx.draft.inputsConfirmed),
    };
  }

  const { elicitation, missingFields } = determineNextElicitation(
    nextDraft,
    selectedWorkflow,
    repoChanged ? [] : ctx.workflows,
  );

  const shouldDispatch =
    elicitation === 'confirm' && Boolean(parsed.userConfirmedDispatch);

  return {
    reply: parsed.reply,
    draft: nextDraft,
    elicitation: shouldDispatch ? 'none' : elicitation,
    shouldDispatch,
    missingFields,
  };
}
