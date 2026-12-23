import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { RepoSummary, WorkflowRunSummary } from '../types';
import {
  formatRelativeTime,
  getRunStatusDisplay,
  safeExternalUrl,
} from '../lib/formatters';

interface RecentRunsViewProps {
  repos: RepoSummary[];
  defaultRepoFullName: string | null;
}

type StatusFilter = 'all' | 'active' | 'success' | 'failed';

export function RecentRunsView({ repos, defaultRepoFullName }: RecentRunsViewProps) {
  const [selectedRepo, setSelectedRepo] = useState<string>(
    defaultRepoFullName || repos[0]?.fullName || '',
  );
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedRepo && (defaultRepoFullName || repos[0]?.fullName)) {
      setSelectedRepo(defaultRepoFullName || repos[0].fullName);
    }
  }, [defaultRepoFullName, repos, selectedRepo]);

  const loadRuns = useCallback(async (repoFullName: string) => {
    const [owner, repo] = repoFullName.split('/');
    if (!owner || !repo) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/runs?per_page=30`,
        { credentials: 'include' },
      );
      const data = (await resp.json()) as { runs?: WorkflowRunSummary[]; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not load workflow runs.');
      setRuns(data.runs || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workflow runs.');
      setRuns([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedRepo) {
      void loadRuns(selectedRepo);
    }
  }, [selectedRepo, loadRuns]);

  const filteredRuns = runs.filter((run) => {
    const display = getRunStatusDisplay(run.status, run.conclusion);
    if (filter === 'active') return display.tone === 'running';
    if (filter === 'success') return display.tone === 'success';
    if (filter === 'failed') return display.tone === 'failure';
    return true;
  });

  return (
    <div className="max-w-6xl mx-auto px-6 lg:px-10 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E2E8F0]">
        <div>
          <p className="text-xs font-medium text-[#64748B] mb-1">
            GitHub Actions History
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            Recent runs
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            value={selectedRepo}
            onChange={(e) => setSelectedRepo(e.target.value)}
            aria-label="Select repository"
            className="px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
          >
            {repos.length === 0 && <option value="">No repositories</option>}
            {repos.map((r) => (
              <option key={r.id} value={r.fullName}>
                {r.fullName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadRuns(selectedRepo)}
            disabled={loading || !selectedRepo}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Interactive Segmented Status Filter */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/60">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'success', label: 'Succeeded' },
              { id: 'failed', label: 'Failed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-xs text-[#64748B] tabular-nums">
          {filteredRuns.length} run{filteredRuns.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Runs Table */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        {error ? (
          <div className="p-6 text-sm text-[#B91C1C]">{error}</div>
        ) : loading && runs.length === 0 ? (
          <div className="divide-y divide-[#F1F5F9]">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="h-4 w-60 bg-[#F1F5F9] rounded animate-pulse" />
                <div className="h-4 w-24 bg-[#F1F5F9] rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredRuns.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm font-medium text-[#0F172A]">No workflow runs match</p>
            <p className="text-xs text-[#64748B]">
              {runs.length === 0
                ? 'Trigger a workflow from the CI/CD Agent to see it appear here.'
                : 'Try switching the status filter above.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="px-5 py-2.5">Workflow</th>
                  <th className="px-5 py-2.5">Status</th>
                  <th className="px-5 py-2.5">Branch</th>
                  <th className="px-5 py-2.5">Trigger</th>
                  <th className="px-5 py-2.5">Started</th>
                  <th className="px-5 py-2.5 text-right">GitHub</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-sm">
                {filteredRuns.map((run) => {
                  const display = getRunStatusDisplay(run.status, run.conclusion);
                  const url = safeExternalUrl(run.htmlUrl);
                  return (
                    <tr key={run.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-5 py-3">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="font-medium text-[#0F172A] truncate">
                            {run.name}
                          </span>
                          <span className="font-mono text-xs text-[#64748B] tabular-nums shrink-0">
                            #{run.runNumber}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap">
                        {display.tone === 'success' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{display.label}</span>
                          </span>
                        )}
                        {display.tone === 'failure' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C]">
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{display.label}</span>
                          </span>
                        )}
                        {display.tone === 'running' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{display.label}</span>
                          </span>
                        )}
                        {display.tone === 'neutral' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B]">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{display.label}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-[#475569]">
                        {run.headBranch} · {run.headSha}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#64748B]">
                        {run.event.replace(/_/g, ' ')} · @{run.actorLogin}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                        {formatRelativeTime(run.createdAt)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-[#94A3B8]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
