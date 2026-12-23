import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  GitBranch,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Workflow,
} from 'lucide-react';
import type {
  BranchSummary,
  ElicitationKind,
  PipelineDraft,
  RepoSummary,
  WorkflowSummary,
} from '../types';
import { DISPATCH_YAML_SNIPPET } from '../lib/formatters';

interface ElicitationCardProps {
  kind: ElicitationKind;
  draft: PipelineDraft;
  repos: RepoSummary[];
  workflows: WorkflowSummary[];
  branches: BranchSummary[];
  loadingDetails: boolean;
  dispatching: boolean;
  onSelectRepo: (repo: RepoSummary) => void;
  onSelectWorkflow: (wf: WorkflowSummary) => void;
  onSelectBranch: (branchName: string) => void;
  onSubmitInputs: (inputs: Record<string, string>) => void;
  onConfirmDispatch: () => void;
  onReset: () => void;
  onJumpStep: (step: ElicitationKind) => void;
}

export function ElicitationCard({
  kind,
  draft,
  repos,
  workflows,
  branches,
  loadingDetails,
  dispatching,
  onSelectRepo,
  onSelectWorkflow,
  onSelectBranch,
  onSubmitInputs,
  onConfirmDispatch,
  onReset,
  onJumpStep,
}: ElicitationCardProps) {
  const [repoQuery, setRepoQuery] = useState('');
  const [customBranch, setCustomBranch] = useState('');
  const [copiedYaml, setCopiedYaml] = useState(false);

  const selectedWorkflow = workflows.find((w) => w.id === draft.workflowId);
  const [inputValues, setInputValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!selectedWorkflow) return;
    const initial: Record<string, string> = {};
    for (const inp of selectedWorkflow.inputs) {
      initial[inp.name] = draft.inputs[inp.name] ?? inp.default ?? '';
    }
    setInputValues(initial);
  }, [selectedWorkflow, draft.inputs]);

  if (kind === 'none') return null;

  // ---------- 1. Repository Elicitation ----------
  if (kind === 'repo') {
    const q = repoQuery.trim().toLowerCase();
    const filtered = q
      ? repos.filter(
          (r) =>
            r.fullName.toLowerCase().includes(q) ||
            (r.description && r.description.toLowerCase().includes(q)),
        )
      : repos;

    return (
      <div className="mt-3 rounded-xl border border-[#CBD5E1] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <GitBranch className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Select repository</span>
          </div>
          <span className="text-xs text-[#64748B] tabular-nums">
            {filtered.length} available
          </span>
        </div>

        <div className="px-4 py-2.5 border-b border-[#F1F5F9] flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
          <input
            type="text"
            value={repoQuery}
            onChange={(e) => setRepoQuery(e.target.value)}
            placeholder="Filter your repositories..."
            className="w-full text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
          />
        </div>

        <div className="max-h-60 overflow-y-auto thin-scroll divide-y divide-[#F1F5F9]">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#64748B]">
              No matching repositories found. Try another search term.
            </div>
          ) : (
            filtered.slice(0, 25).map((repo) => (
              <button
                key={repo.id}
                type="button"
                onClick={() => onSelectRepo(repo)}
                className="w-full text-left px-4 py-2.5 hover:bg-[#EFF6FF] transition-colors flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {repo.private ? (
                      <Lock className="w-3 h-3 text-[#64748B] shrink-0" />
                    ) : (
                      <GitBranch className="w-3 h-3 text-[#64748B] shrink-0" />
                    )}
                    <span className="font-mono text-[13px] font-medium text-[#0F172A] group-hover:text-[#1D4ED8] truncate">
                      {repo.fullName}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] mt-0.5 truncate">
                    {repo.private ? 'Private' : 'Public'} · default {repo.defaultBranch}
                    {repo.language ? ` · ${repo.language}` : ''}
                  </p>
                </div>
                <span className="text-xs font-medium text-[#1D4ED8] opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap shrink-0">
                  Select
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  // ---------- 2. Workflow Elicitation ----------
  if (kind === 'workflow') {
    const dispatchable = workflows.filter((w) => w.supportsDispatch);
    const nonDispatchable = workflows.filter((w) => !w.supportsDispatch);

    const handleCopyYaml = async () => {
      try {
        await navigator.clipboard.writeText(DISPATCH_YAML_SNIPPET);
        setCopiedYaml(true);
        window.setTimeout(() => setCopiedYaml(false), 1800);
      } catch {
        // Ignore clipboard errors
      }
    };

    return (
      <div className="mt-3 rounded-xl border border-[#CBD5E1] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <Workflow className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Select workflow in {draft.repoFullName}</span>
          </div>
          <button
            type="button"
            onClick={() => onJumpStep('repo')}
            className="text-xs text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
          >
            Change repo
          </button>
        </div>

        {loadingDetails ? (
          <div className="px-4 py-6 flex items-center justify-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
            <span>Reading workflows from GitHub...</span>
          </div>
        ) : dispatchable.length > 0 ? (
          <div className="divide-y divide-[#F1F5F9]">
            {dispatchable.map((wf) => (
              <button
                key={wf.id}
                type="button"
                onClick={() => onSelectWorkflow(wf)}
                className="w-full text-left px-4 py-3 hover:bg-[#EFF6FF] transition-colors flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#0F172A] group-hover:text-[#1D4ED8] truncate">
                    {wf.name}
                  </p>
                  <p className="text-xs text-[#64748B] font-mono mt-0.5 truncate">
                    {wf.path}
                    {wf.inputs.length > 0
                      ? ` · ${wf.inputs.length} input${wf.inputs.length === 1 ? '' : 's'}`
                      : ' · no inputs'}
                  </p>
                </div>
                <span className="text-xs font-medium text-[#1D4ED8] whitespace-nowrap shrink-0">
                  Select
                </span>
              </button>
            ))}
            {nonDispatchable.length > 0 && (
              <div className="px-4 py-2.5 bg-[#F8FAFC] text-xs text-[#64748B]">
                {nonDispatchable.length} other workflow
                {nonDispatchable.length === 1 ? ' does' : 's do'} not define{' '}
                <code className="font-mono text-[11px] text-[#334155]">workflow_dispatch</code>.
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <p className="text-xs text-[#475569] leading-relaxed">
              {workflows.length === 0
                ? 'This repository does not have any active GitHub Actions workflows yet.'
                : `Found ${workflows.length} workflow${workflows.length === 1 ? '' : 's'}, but none enable manual dispatch. Add the trigger below to your YAML file to run it from TestBench:`}
            </p>
            <div className="rounded-lg bg-[#0F172A] text-[#E2E8F0] p-3 relative">
              <pre className="font-mono text-[11px] leading-relaxed overflow-x-auto">
                {DISPATCH_YAML_SNIPPET}
              </pre>
              <button
                type="button"
                onClick={handleCopyYaml}
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#E2E8F0] bg-[#1E293B] hover:bg-[#334155] rounded transition-colors whitespace-nowrap shrink-0"
              >
                {copiedYaml ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => onJumpStep('repo')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Choose a different repository
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- 3. Branch Elicitation ----------
  if (kind === 'branch') {
    const activeRepo = repos.find((r) => r.fullName === draft.repoFullName);
    const orderedBranches = [...branches].sort((a, b) => {
      if (a.name === activeRepo?.defaultBranch) return -1;
      if (b.name === activeRepo?.defaultBranch) return 1;
      return a.name.localeCompare(b.name);
    });

    const submitCustom = (e: React.FormEvent) => {
      e.preventDefault();
      if (customBranch.trim()) {
        onSelectBranch(customBranch.trim());
      }
    };

    return (
      <div className="mt-3 rounded-xl border border-[#CBD5E1] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <GitBranch className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Select branch or tag</span>
          </div>
          <button
            type="button"
            onClick={() => onJumpStep('workflow')}
            className="text-xs text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
          >
            Change workflow
          </button>
        </div>

        {loadingDetails ? (
          <div className="px-4 py-6 flex items-center justify-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
            <span>Loading branches...</span>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              {orderedBranches.slice(0, 18).map((b) => {
                const isDefault = b.name === activeRepo?.defaultBranch;
                return (
                  <button
                    key={b.name}
                    type="button"
                    onClick={() => onSelectBranch(b.name)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                      isDefault
                        ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] font-medium hover:bg-[#DBEAFE]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]'
                    }`}
                  >
                    <span>{b.name}</span>
                    {isDefault && <span className="font-sans text-[11px] text-[#1E40AF]">· default</span>}
                  </button>
                );
              })}
            </div>

            <form onSubmit={submitCustom} className="pt-2 border-t border-[#F1F5F9] flex items-center gap-2">
              <input
                type="text"
                value={customBranch}
                onChange={(e) => setCustomBranch(e.target.value)}
                placeholder="Or enter a branch / tag name..."
                className="flex-1 px-3 py-1.5 text-xs font-mono rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
              />
              <button
                type="submit"
                disabled={!customBranch.trim()}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                Use ref
              </button>
            </form>
          </div>
        )}
      </div>
    );
  }

  // ---------- 4. Workflow Inputs Elicitation ----------
  if (kind === 'inputs' && selectedWorkflow) {
    const canContinue = selectedWorkflow.inputs.every(
      (inp) => !inp.required || (inputValues[inp.name] ?? '').trim().length > 0,
    );

    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!canContinue) return;
      onSubmitInputs(inputValues);
    };

    return (
      <form
        onSubmit={handleSubmit}
        className="mt-3 rounded-xl border border-[#CBD5E1] bg-white overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Workflow inputs · {selectedWorkflow.name}</span>
          </div>
          <button
            type="button"
            onClick={() => onJumpStep('branch')}
            className="text-xs text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
          >
            Change branch
          </button>
        </div>

        <div className="p-4 space-y-4">
          {selectedWorkflow.inputs.map((inp) => {
            const val = inputValues[inp.name] ?? '';
            return (
              <div key={inp.name} className="space-y-1.5">
                <label className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-mono font-medium text-[#0F172A]">{inp.name}</span>
                  <span className="text-[#64748B]">
                    {inp.required ? 'Required' : 'Optional'} · {inp.type}
                  </span>
                </label>
                {inp.description && (
                  <p className="text-xs text-[#64748B]">{inp.description}</p>
                )}

                {inp.type === 'choice' && inp.options && inp.options.length > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {inp.options.map((opt) => {
                      const active = val === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setInputValues((prev) => ({ ...prev, [inp.name]: opt }))
                          }
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:border-[#94A3B8]'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                ) : inp.type === 'boolean' ? (
                  <div className="inline-flex items-center p-1 rounded-lg bg-[#F1F5F9]">
                    {['true', 'false'].map((boolVal) => {
                      const active = val === boolVal;
                      return (
                        <button
                          key={boolVal}
                          type="button"
                          onClick={() =>
                            setInputValues((prev) => ({ ...prev, [inp.name]: boolVal }))
                          }
                          className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-white text-[#0F172A] shadow-xs'
                              : 'text-[#64748B] hover:text-[#0F172A]'
                          }`}
                        >
                          {boolVal === 'true' ? 'True' : 'False'}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type={inp.type === 'number' ? 'number' : 'text'}
                    value={val}
                    required={inp.required}
                    onChange={(e) =>
                      setInputValues((prev) => ({ ...prev, [inp.name]: e.target.value }))
                    }
                    placeholder={inp.default ? `Default: ${inp.default}` : 'Enter value...'}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
                  />
                )}
              </div>
            );
          })}

          <div className="pt-2 border-t border-[#F1F5F9] flex items-center justify-end gap-2">
            <button
              type="submit"
              disabled={!canContinue}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Continue to review
            </button>
          </div>
        </div>
      </form>
    );
  }

  // ---------- 5. Confirmation Summary & Dispatch ----------
  if (kind === 'confirm') {
    const inputEntries = Object.entries(draft.inputs).filter(([, v]) => v !== '');

    return (
      <div className="mt-3 rounded-xl border border-[#BFDBFE] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#EFF6FF] bg-[#F8FAFC] flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-[#0F172A]">
            Confirm pipeline run
          </span>
          <button
            type="button"
            onClick={onReset}
            disabled={dispatching}
            className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#0F172A] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Start over</span>
          </button>
        </div>

        <dl className="divide-y divide-[#F1F5F9] text-xs">
          <div className="px-4 py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#64748B]">Repository</dt>
            <dd className="font-mono font-medium text-[#0F172A] flex items-center gap-2">
              <span>{draft.repoFullName}</span>
              <button
                type="button"
                onClick={() => onJumpStep('repo')}
                className="font-sans text-[#1D4ED8] hover:underline font-normal"
              >
                Edit
              </button>
            </dd>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#64748B]">Workflow</dt>
            <dd className="font-medium text-[#0F172A] flex items-center gap-2">
              <span>{draft.workflowName}</span>
              <button
                type="button"
                onClick={() => onJumpStep('workflow')}
                className="text-[#1D4ED8] hover:underline font-normal"
              >
                Edit
              </button>
            </dd>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#64748B]">Branch</dt>
            <dd className="font-mono font-medium text-[#0F172A] flex items-center gap-2">
              <span>{draft.branch}</span>
              <button
                type="button"
                onClick={() => onJumpStep('branch')}
                className="font-sans text-[#1D4ED8] hover:underline font-normal"
              >
                Edit
              </button>
            </dd>
          </div>
          {inputEntries.length > 0 && (
            <div className="px-4 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <dt className="text-[#64748B]">Inputs</dt>
                <button
                  type="button"
                  onClick={() => onJumpStep('inputs')}
                  className="text-[#1D4ED8] hover:underline"
                >
                  Edit
                </button>
              </div>
              <div className="space-y-1 pl-2">
                {inputEntries.map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-4 font-mono">
                    <span className="text-[#475569]">{k}</span>
                    <span className="text-[#0F172A]">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </dl>

        <div className="px-4 py-3 border-t border-[#F1F5F9] bg-[#F8FAFC] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onConfirmDispatch}
            disabled={dispatching}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {dispatching ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Launching...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>Run Pipeline</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
