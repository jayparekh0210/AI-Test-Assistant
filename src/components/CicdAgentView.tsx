import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  AgentChatResponse,
  AgentMessage,
  BranchSummary,
  ElicitationKind,
  GitHubUser,
  PipelineDraft,
  RepoSummary,
  WorkflowRunSummary,
  WorkflowSummary,
} from '../types';
import { ElicitationCard } from './ElicitationCard';
import {
  formatRelativeTime,
  getRunStatusDisplay,
  safeExternalUrl,
} from '../lib/formatters';

interface CicdAgentViewProps {
  user: GitHubUser;
  repos: RepoSummary[];
  initialRepo: RepoSummary | null;
  onRepoSelected?: (repoFullName: string) => void;
}

const EMPTY_DRAFT: PipelineDraft = {
  repoFullName: null,
  workflowId: null,
  workflowName: null,
  workflowPath: null,
  branch: null,
  inputs: {},
  inputsConfirmed: false,
};

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function RunStatusBadge({ status, conclusion }: { status: string; conclusion: string | null }) {
  const display = getRunStatusDisplay(status, conclusion);
  if (display.tone === 'success') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>{display.label}</span>
      </span>
    );
  }
  if (display.tone === 'failure') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C]">
        <XCircle className="w-3.5 h-3.5" />
        <span>{display.label}</span>
      </span>
    );
  }
  if (display.tone === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309]">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>{display.label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B]">
      <Clock className="w-3.5 h-3.5" />
      <span>{display.label}</span>
    </span>
  );
}

export function CicdAgentView({
  user,
  repos,
  initialRepo,
  onRepoSelected,
}: CicdAgentViewProps) {
  const [draft, setDraft] = useState<PipelineDraft>(EMPTY_DRAFT);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);

  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [repoRuns, setRepoRuns] = useState<WorkflowRunSummary[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [mobileTab, setMobileTab] = useState<'chat' | 'details'>('chat');

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      stopPolling();
      chatAbortRef.current?.abort();
    },
    [stopPolling],
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const fetchRepoDetails = useCallback(async (repoFullName: string) => {
    const [owner, repo] = repoFullName.split('/');
    if (!owner || !repo) return { workflows: [] as WorkflowSummary[], branches: [] as BranchSummary[] };
    setLoadingDetails(true);
    try {
      const [wfRes, brRes] = await Promise.all([
        fetch(`/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/workflows`, {
          credentials: 'include',
        }),
        fetch(`/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`, {
          credentials: 'include',
        }),
      ]);
      const wfData = wfRes.ok ? ((await wfRes.json()) as { workflows: WorkflowSummary[] }) : { workflows: [] };
      const brData = brRes.ok ? ((await brRes.json()) as { branches: BranchSummary[] }) : { branches: [] };
      setWorkflows(wfData.workflows);
      setBranches(brData.branches);
      return { workflows: wfData.workflows, branches: brData.branches };
    } catch {
      setWorkflows([]);
      setBranches([]);
      return { workflows: [], branches: [] };
    } finally {
      setLoadingDetails(false);
    }
  }, []);

  const fetchRepoRuns = useCallback(async (repoFullName: string) => {
    const [owner, repo] = repoFullName.split('/');
    if (!owner || !repo) return [] as WorkflowRunSummary[];
    setLoadingRuns(true);
    try {
      const resp = await fetch(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/runs?per_page=8`,
        { credentials: 'include' },
      );
      if (!resp.ok) return [];
      const data = (await resp.json()) as { runs: WorkflowRunSummary[] };
      setRepoRuns(data.runs);
      return data.runs;
    } catch {
      return [];
    } finally {
      setLoadingRuns(false);
    }
  }, []);

  const markPriorElicitationsResolved = (list: AgentMessage[]) =>
    list.map((m) => (m.elicitation && m.elicitation !== 'none' ? { ...m, resolved: true } : m));

  // Initial welcome or preselected repository greeting
  useEffect(() => {
    if (initialRepo) {
      const nextDraft: PipelineDraft = {
        ...EMPTY_DRAFT,
        repoFullName: initialRepo.fullName,
      };
      setDraft(nextDraft);
      onRepoSelected?.(initialRepo.fullName);
      setMessages([
        {
          id: makeId(),
          role: 'assistant',
          text: `Signed in as @${user.login}. I have ${initialRepo.fullName} ready — which workflow would you like to run?`,
          timestamp: nowTime(),
          elicitation: 'workflow',
          draftSnapshot: nextDraft,
        },
      ]);
      void fetchRepoDetails(initialRepo.fullName);
      void fetchRepoRuns(initialRepo.fullName);
    } else if (messages.length === 0) {
      setMessages([
        {
          id: makeId(),
          role: 'assistant',
          text: `Hi ${user.name || user.login}, I have your GitHub account (@${user.login}) connected. Tell me to run a pipeline, or choose a repository below to get started.`,
          timestamp: nowTime(),
          elicitation: 'none',
        },
      ]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRepo?.fullName]);

  const pollDispatchedRun = useCallback(
    (
      messageId: string,
      repoFullName: string,
      workflowId: number,
      branch: string,
      dispatchedAtIso: string,
    ) => {
      stopPolling();
      let attempts = 0;
      const dispatchTimeMs = new Date(dispatchedAtIso).getTime() - 15000;

      const tick = async () => {
        attempts += 1;
        const runs = await fetchRepoRuns(repoFullName);
        const match = runs.find(
          (r) =>
            r.workflowId === workflowId &&
            r.headBranch === branch &&
            new Date(r.createdAt).getTime() >= dispatchTimeMs,
        );

        if (match) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId && m.dispatchedRun
                ? { ...m, dispatchedRun: { ...m.dispatchedRun, run: match } }
                : m,
            ),
          );
          if (match.status === 'completed') {
            stopPolling();
            return;
          }
        }

        if (attempts >= 18) {
          stopPolling();
        }
      };

      window.setTimeout(() => {
        void tick();
      }, 2200);
      pollTimerRef.current = window.setInterval(() => {
        void tick();
      }, 4500);
    },
    [fetchRepoRuns, stopPolling],
  );

  const executeDispatch = useCallback(
    async (targetDraft: PipelineDraft) => {
      if (
        !targetDraft.repoFullName ||
        !targetDraft.workflowId ||
        !targetDraft.branch
      ) {
        return;
      }

      setDispatching(true);
      setAgentError(null);

      try {
        const resp = await fetch('/api/github/dispatch', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repoFullName: targetDraft.repoFullName,
            workflowId: targetDraft.workflowId,
            ref: targetDraft.branch,
            inputs: targetDraft.inputs,
          }),
        });

        const data = (await resp.json()) as {
          ok?: boolean;
          dispatchedAt?: string;
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || 'GitHub rejected the workflow dispatch.');
        }

        const dispatchedAt = data.dispatchedAt || new Date().toISOString();
        const runMsgId = makeId();
        const dispatchedWorkflowName = targetDraft.workflowName || 'Workflow';
        const dispatchedBranch = targetDraft.branch;
        const dispatchedRepo = targetDraft.repoFullName;

        setMessages((prev) => [
          ...markPriorElicitationsResolved(prev),
          {
            id: runMsgId,
            role: 'assistant',
            text: `Pipeline dispatched on ${dispatchedRepo} (${dispatchedBranch}). Monitoring GitHub Actions for the new run.`,
            timestamp: nowTime(),
            elicitation: 'none',
            dispatchedRun: {
              repoFullName: dispatchedRepo,
              workflowId: targetDraft.workflowId!,
              workflowName: dispatchedWorkflowName,
              branch: dispatchedBranch,
              inputs: { ...targetDraft.inputs },
              dispatchedAt,
              run: null,
            },
          },
        ]);

        pollDispatchedRun(
          runMsgId,
          dispatchedRepo,
          targetDraft.workflowId,
          dispatchedBranch,
          dispatchedAt,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Dispatch failed.';
        setAgentError(message);
        setMessages((prev) => [
          ...prev,
          {
            id: makeId(),
            role: 'assistant',
            text: `I couldn't launch that workflow: ${message}`,
            timestamp: nowTime(),
            elicitation: 'confirm',
            draftSnapshot: targetDraft,
          },
        ]);
      } finally {
        setDispatching(false);
      }
    },
    [pollDispatchedRun],
  );

  // ---------- Direct Elicitation Selection Handlers ----------

  const handleSelectRepo = async (repo: RepoSummary) => {
    const nextDraft: PipelineDraft = {
      ...EMPTY_DRAFT,
      repoFullName: repo.fullName,
    };
    setDraft(nextDraft);
    onRepoSelected?.(repo.fullName);
    setMessages((prev) => [
      ...markPriorElicitationsResolved(prev),
      { id: makeId(), role: 'user', text: repo.fullName, timestamp: nowTime() },
      {
        id: makeId(),
        role: 'assistant',
        text: `Great — which workflow in ${repo.fullName} should I run?`,
        timestamp: nowTime(),
        elicitation: 'workflow',
        draftSnapshot: nextDraft,
      },
    ]);
    await fetchRepoDetails(repo.fullName);
    void fetchRepoRuns(repo.fullName);
  };

  const handleSelectWorkflow = (wf: WorkflowSummary) => {
    const defaults: Record<string, string> = {};
    for (const inp of wf.inputs) {
      if (inp.default !== undefined) defaults[inp.name] = inp.default;
    }
    const nextDraft: PipelineDraft = {
      ...draft,
      workflowId: wf.id,
      workflowName: wf.name,
      workflowPath: wf.path,
      inputs: defaults,
      inputsConfirmed: wf.inputs.length === 0,
    };
    setDraft(nextDraft);
    const nextStep: ElicitationKind = nextDraft.branch
      ? wf.inputs.length > 0
        ? 'inputs'
        : 'confirm'
      : 'branch';

    setMessages((prev) => [
      ...markPriorElicitationsResolved(prev),
      { id: makeId(), role: 'user', text: wf.name, timestamp: nowTime() },
      {
        id: makeId(),
        role: 'assistant',
        text:
          nextStep === 'branch'
            ? `Got it, "${wf.name}". Which branch or tag should it run on?`
            : nextStep === 'inputs'
              ? `Please review the inputs for "${wf.name}".`
              : `Everything is set for "${wf.name}". Review the summary and run when ready.`,
        timestamp: nowTime(),
        elicitation: nextStep,
        draftSnapshot: nextDraft,
      },
    ]);
  };

  const handleSelectBranch = (branchName: string) => {
    const selectedWf = workflows.find((w) => w.id === draft.workflowId);
    const hasInputs = Boolean(selectedWf && selectedWf.inputs.length > 0);
    const nextDraft: PipelineDraft = {
      ...draft,
      branch: branchName,
      inputsConfirmed: !hasInputs,
    };
    setDraft(nextDraft);
    const nextStep: ElicitationKind = hasInputs ? 'inputs' : 'confirm';
    setMessages((prev) => [
      ...markPriorElicitationsResolved(prev),
      { id: makeId(), role: 'user', text: branchName, timestamp: nowTime() },
      {
        id: makeId(),
        role: 'assistant',
        text:
          nextStep === 'inputs'
            ? `Branch set to ${branchName}. This workflow accepts inputs — confirm your values below.`
            : `All details are ready for ${draft.repoFullName} on ${branchName}. Confirm below to start the pipeline.`,
        timestamp: nowTime(),
        elicitation: nextStep,
        draftSnapshot: nextDraft,
      },
    ]);
  };

  const handleSubmitInputs = (inputs: Record<string, string>) => {
    const nextDraft: PipelineDraft = {
      ...draft,
      inputs,
      inputsConfirmed: true,
    };
    setDraft(nextDraft);
    const summaryPairs = Object.entries(inputs)
      .filter(([, v]) => v !== '')
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');

    setMessages((prev) => [
      ...markPriorElicitationsResolved(prev),
      {
        id: makeId(),
        role: 'user',
        text: summaryPairs || 'Use default inputs',
        timestamp: nowTime(),
      },
      {
        id: makeId(),
        role: 'assistant',
        text: `Inputs saved. Review the summary below and click Run Pipeline to dispatch it on GitHub Actions.`,
        timestamp: nowTime(),
        elicitation: 'confirm',
        draftSnapshot: nextDraft,
      },
    ]);
  };

  const handleJumpStep = (step: ElicitationKind) => {
    const labels: Record<ElicitationKind, string> = {
      repo: 'Choose a different repository below.',
      workflow: `Pick the workflow to run in ${draft.repoFullName || 'this repository'}.`,
      branch: 'Select or enter the branch or tag to run on.',
      inputs: 'Update the workflow input values below.',
      confirm: 'Review your pipeline details and launch when ready.',
      none: '',
    };
    setMessages((prev) => [
      ...markPriorElicitationsResolved(prev),
      {
        id: makeId(),
        role: 'assistant',
        text: labels[step],
        timestamp: nowTime(),
        elicitation: step,
        draftSnapshot: draft,
      },
    ]);
    setMobileTab('chat');
  };

  const handleReset = () => {
    stopPolling();
    setMobileTab('chat');
    setDraft(EMPTY_DRAFT);
    setWorkflows([]);
    setBranches([]);
    setRepoRuns([]);
    setAgentError(null);
    setMessages([
      {
        id: makeId(),
        role: 'assistant',
        text: `Started a fresh pipeline request for @${user.login}. Which repository would you like to run?`,
        timestamp: nowTime(),
        elicitation: 'repo',
      },
    ]);
  };

  // ---------- Natural Language Chat Submission ----------

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? composerText).trim();
    if (!text || sending || dispatching) return;

    setComposerText('');
    setAgentError(null);

    const userMsg: AgentMessage = {
      id: makeId(),
      role: 'user',
      text,
      timestamp: nowTime(),
    };

    const history = [...messages, userMsg]
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...markPriorElicitationsResolved(prev), userMsg]);
    setSending(true);

    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 14000);

    try {
      const resp = await fetch('/api/agent/chat', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history,
          draft,
        }),
      });

      const data = (await resp.json()) as AgentChatResponse & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'The CI/CD Agent encountered an error.');
      }

      const prevRepo = draft.repoFullName;
      setDraft(data.draft);

      if (data.draft.repoFullName && data.draft.repoFullName !== prevRepo) {
        onRepoSelected?.(data.draft.repoFullName);
        void fetchRepoDetails(data.draft.repoFullName);
        void fetchRepoRuns(data.draft.repoFullName);
      }

      if (data.shouldDispatch) {
        setSending(false);
        await executeDispatch(data.draft);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: makeId(),
            role: 'assistant',
            text: data.reply,
            timestamp: nowTime(),
            elicitation: data.elicitation,
            draftSnapshot: data.draft,
          },
        ]);
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') {
        setAgentError('Request timed out or was cancelled. Please try again.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to reach CI/CD Agent.';
        setAgentError(msg);
        setMessages((prev) => [
          ...prev,
          {
            id: makeId(),
            role: 'assistant',
            text: msg,
            timestamp: nowTime(),
            elicitation: 'none',
          },
        ]);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setSending(false);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const selectedWorkflow = workflows.find((w) => w.id === draft.workflowId);
  const starterPrompts = [
    'Run a pipeline for me',
    repos[0] ? `Deploy ${repos[0].name} on ${repos[0].defaultBranch}` : 'List my repositories',
  ];

  const steps: Array<{ label: string; value: string | null; jump: ElicitationKind }> = [
    { label: 'Repository', value: draft.repoFullName, jump: 'repo' },
    { label: 'Workflow', value: draft.workflowName, jump: 'workflow' },
    { label: 'Branch', value: draft.branch, jump: 'branch' },
    {
      label: 'Inputs',
      value: selectedWorkflow
        ? selectedWorkflow.inputs.length === 0
          ? 'None required'
          : draft.inputsConfirmed
            ? `${Object.keys(draft.inputs).length} configured`
            : null
        : null,
      jump: 'inputs',
    },
  ];

  return (
    <div className="h-[calc(100dvh-3.5rem)] md:h-dvh flex flex-col lg:flex-row bg-[#F8FAFC] overflow-hidden">
      {/* Mobile-only top switcher bar (keeps Chat and Details cleanly accessible) */}
      <div className="lg:hidden h-12 border-b border-[#E2E8F0] bg-white px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
          <button
            type="button"
            onClick={() => setMobileTab('chat')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mobileTab === 'chat'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#64748B]'
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('details')}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mobileTab === 'details'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#64748B]'
            }`}
          >
            Details{repoRuns.length > 0 ? ` (${repoRuns.length})` : ''}
          </button>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#475569] border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>New run</span>
        </button>
      </div>

      {/* Left: Conversation & Elicitation Stream */}
      <div
        className={`flex-1 flex-col min-w-0 min-h-0 ${
          mobileTab === 'chat' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {/* Desktop Workspace Header */}
        <header className="hidden lg:flex h-14 border-b border-[#E2E8F0] bg-white px-7 items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <h1 className="text-sm font-semibold text-[#0F172A] truncate">
              CI/CD Agent
            </h1>
            <span className="text-xs text-[#64748B] truncate">
              · Natural-language GitHub Actions dispatch
            </span>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New run</span>
          </button>
        </header>

        {/* Messages Stream */}
        <div className="flex-1 overflow-y-auto thin-scroll px-4 lg:px-7 py-5 lg:py-6">
          <div className="max-w-2xl mx-auto space-y-6">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-2 mb-1.5 text-[11px] text-[#64748B]">
                    <span className="font-medium text-[#334155]">
                      {isUser ? `@${user.login}` : 'CI/CD Agent'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{msg.timestamp}</span>
                  </div>

                  <div
                    className={`rounded-xl px-4 py-3 text-sm leading-relaxed max-w-full ${
                      isUser
                        ? 'bg-[#0F172A] text-white'
                        : 'bg-white border border-[#E2E8F0] text-[#0F172A] w-full'
                    }`}
                  >
                    <p>{msg.text}</p>

                    {/* Active Interactive Elicitation Widget */}
                    {!isUser &&
                      msg.elicitation &&
                      msg.elicitation !== 'none' &&
                      !msg.resolved && (
                        <ElicitationCard
                          kind={msg.elicitation}
                          draft={draft}
                          repos={repos}
                          workflows={workflows}
                          branches={branches}
                          loadingDetails={loadingDetails}
                          dispatching={dispatching}
                          onSelectRepo={(r) => void handleSelectRepo(r)}
                          onSelectWorkflow={handleSelectWorkflow}
                          onSelectBranch={handleSelectBranch}
                          onSubmitInputs={handleSubmitInputs}
                          onConfirmDispatch={() => void executeDispatch(draft)}
                          onReset={handleReset}
                          onJumpStep={handleJumpStep}
                        />
                      )}

                    {/* Dispatched Run Live Card */}
                    {msg.dispatchedRun && (
                      <div className="mt-3 pt-3 border-t border-[#F1F5F9] space-y-2.5">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="font-mono text-xs text-[#0F172A]">
                            {msg.dispatchedRun.repoFullName} · {msg.dispatchedRun.workflowName} ·{' '}
                            {msg.dispatchedRun.branch}
                          </div>
                          {msg.dispatchedRun.run ? (
                            <RunStatusBadge
                              status={msg.dispatchedRun.run.status}
                              conclusion={msg.dispatchedRun.run.conclusion}
                            />
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Waiting for runner</span>
                            </span>
                          )}
                        </div>

                        {msg.dispatchedRun.run && (
                          <div className="flex items-center justify-between gap-4 text-xs text-[#64748B]">
                            <span className="tabular-nums font-mono">
                              Run #{msg.dispatchedRun.run.runNumber} ·{' '}
                              {msg.dispatchedRun.run.headSha}
                            </span>
                            {safeExternalUrl(msg.dispatchedRun.run.htmlUrl) && (
                              <a
                                href={safeExternalUrl(msg.dispatchedRun.run.htmlUrl)!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                              >
                                <span>View on GitHub</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex items-center justify-between gap-3 text-xs text-[#64748B] px-1">
                <div className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                  <span>Checking your CI/CD request...</span>
                </div>
                <button
                  type="button"
                  onClick={() => chatAbortRef.current?.abort()}
                  className="text-xs font-medium text-[#475569] hover:text-[#0F172A] underline"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Starter Prompts on fresh chat */}
            {messages.length === 1 && !draft.repoFullName && (
              <div className="pt-2 flex flex-wrap gap-2">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="px-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#334155] hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            {agentError && (
              <div
                role="alert"
                className="flex items-start gap-2 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3.5 py-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                <span>{agentError}</span>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        </div>

        {/* Bottom Composer */}
        <div className="border-t border-[#E2E8F0] bg-white px-5 lg:px-7 py-4 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="max-w-2xl mx-auto flex items-end gap-2.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 focus-within:border-[#1D4ED8] focus-within:bg-white transition-colors"
          >
            <textarea
              rows={1}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Ask to run a pipeline, pick a repo, branch, or confirm..."
              className="flex-1 resize-none bg-transparent text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none max-h-28 py-1"
            />
            <button
              type="submit"
              disabled={!composerText.trim() || sending || dispatching}
              aria-label="Send message"
              className="w-8 h-8 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center hover:bg-[#1E40AF] disabled:opacity-40 transition-colors shrink-0"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>

      {/* Right Panel: Pipeline Draft Context & Live Repo Runs */}
      <aside
        className={`w-full lg:w-80 xl:w-96 flex-1 lg:flex-none min-h-0 border-t lg:border-t-0 lg:border-l border-[#E2E8F0] bg-white flex-col overflow-y-auto thin-scroll ${
          mobileTab === 'details' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {/* Draft Progress */}
        <div className="p-5 border-b border-[#E2E8F0] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#0F172A]">
              Pipeline parameters
            </h2>
            <span className="text-[11px] text-[#64748B]">@{user.login}</span>
          </div>

          <dl className="divide-y divide-[#F1F5F9] text-xs">
            {steps.map((step) => {
              const clickable =
                step.jump === 'repo' ||
                (step.jump === 'workflow' && Boolean(draft.repoFullName)) ||
                (step.jump === 'branch' && Boolean(draft.workflowId)) ||
                (step.jump === 'inputs' && Boolean(selectedWorkflow?.inputs.length));

              return (
                <div
                  key={step.label}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <dt className="text-[#64748B]">{step.label}</dt>
                  <dd className="min-w-0 text-right">
                    {step.value ? (
                      <button
                        type="button"
                        disabled={!clickable}
                        onClick={() => handleJumpStep(step.jump)}
                        className="font-mono text-[#0F172A] hover:text-[#1D4ED8] truncate max-w-[180px] block disabled:hover:text-[#0F172A]"
                      >
                        {step.value}
                      </button>
                    ) : (
                      <span className="text-[#94A3B8]">Pending</span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>

        {/* Selected Repo Live Runs */}
        <div className="p-5 space-y-3 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#0F172A]">
              Recent runs
            </h2>
            {draft.repoFullName && (
              <button
                type="button"
                onClick={() => void fetchRepoRuns(draft.repoFullName!)}
                disabled={loadingRuns}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingRuns ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>

          {!draft.repoFullName ? (
            <p className="text-xs text-[#64748B] leading-relaxed">
              Select a repository to view its latest GitHub Actions runs here.
            </p>
          ) : loadingRuns && repoRuns.length === 0 ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 bg-[#F8FAFC] rounded-lg animate-pulse" />
              ))}
            </div>
          ) : repoRuns.length === 0 ? (
            <p className="text-xs text-[#64748B]">
              No workflow runs recorded for {draft.repoFullName} yet.
            </p>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {repoRuns.map((run) => {
                const url = safeExternalUrl(run.htmlUrl);
                return (
                  <div key={run.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-medium text-[#0F172A] hover:text-[#1D4ED8] truncate"
                        >
                          {run.name}
                        </a>
                      ) : (
                        <span className="text-xs font-medium text-[#0F172A] truncate">
                          {run.name}
                        </span>
                      )}
                      <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                        {formatRelativeTime(run.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-[#64748B] truncate">
                        #{run.runNumber} · {run.headBranch}
                      </span>
                      <RunStatusBadge status={run.status} conclusion={run.conclusion} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
