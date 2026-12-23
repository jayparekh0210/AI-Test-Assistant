import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCode2,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type {
  PullRequestAiReview,
  PullRequestDetail,
  PullRequestSummary,
  RepoSummary,
} from '../types';
import { formatRelativeTime } from '../lib/formatters';

interface PrReviewerViewProps {
  repos: RepoSummary[];
  defaultRepoFullName?: string | null;
}

type PrStateFilter = 'open' | 'closed' | 'all';

function RiskLevelLabel({ level }: { level: PullRequestAiReview['riskLevel'] }) {
  const tone =
    level === 'Critical' || level === 'High'
      ? 'text-[#B91C1C]'
      : level === 'Moderate'
        ? 'text-[#B45309]'
        : 'text-[#15803D]';
  return <span className={`text-xs font-semibold ${tone}`}>{level} risk</span>;
}

function VerdictLabel({ verdict }: { verdict: PullRequestAiReview['verdict'] }) {
  if (verdict === 'Approve') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
        <CheckCircle2 className="w-4 h-4" />
        <span>Approve</span>
      </span>
    );
  }
  if (verdict === 'Changes Requested') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C]">
        <XCircle className="w-4 h-4" />
        <span>Changes Requested</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
      <AlertTriangle className="w-4 h-4" />
      <span>Review Carefully</span>
    </span>
  );
}

function DiffLines({ patch }: { patch: string }) {
  const lines = patch.split('\n');
  return (
    <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto bg-[#0F172A] text-[#E2E8F0] p-3 rounded-lg">
      {lines.map((line, i) => {
        const cls = line.startsWith('+')
          ? 'text-[#86EFAC] bg-[#14532D]/40 block -mx-3 px-3'
          : line.startsWith('-')
            ? 'text-[#FCA5A5] bg-[#7F1D1D]/40 block -mx-3 px-3'
            : line.startsWith('@@')
              ? 'text-[#93C5FD] block -mx-3 px-3'
              : 'block';
        return (
          <span key={i} className={cls}>
            {line || ' '}
          </span>
        );
      })}
    </pre>
  );
}

export function PrReviewerView({ repos, defaultRepoFullName }: PrReviewerViewProps) {
  const initialRepo =
    (defaultRepoFullName && repos.find((r) => r.fullName === defaultRepoFullName)?.fullName) ||
    repos[0]?.fullName ||
    '';

  const [selectedRepo, setSelectedRepo] = useState(initialRepo);
  const [prState, setPrState] = useState<PrStateFilter>('open');
  const [prQuery, setPrQuery] = useState('');

  const [prs, setPrs] = useState<PullRequestSummary[]>([]);
  const [loadingPrs, setLoadingPrs] = useState(false);
  const [prsError, setPrsError] = useState<string | null>(null);

  const [selectedPrNum, setSelectedPrNum] = useState<number | null>(null);
  const [detail, setDetail] = useState<PullRequestDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [review, setReview] = useState<PullRequestAiReview | null>(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!selectedRepo && repos.length > 0) {
      setSelectedRepo(defaultRepoFullName || repos[0].fullName);
    }
  }, [repos, selectedRepo, defaultRepoFullName]);

  const loadPullRequests = useCallback(async (repoFullName: string, state: PrStateFilter) => {
    if (!repoFullName.includes('/')) return;
    const [owner, repo] = repoFullName.split('/');
    setLoadingPrs(true);
    setPrsError(null);
    setPrs([]);
    setSelectedPrNum(null);
    setDetail(null);
    setReview(null);
    setReviewError(null);
    setCheckedItems({});
    setExpandedFiles({});
    try {
      const resp = await fetch(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}`,
        { credentials: 'include' },
      );
      const data = (await resp.json()) as { pulls?: PullRequestSummary[]; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not load pull requests.');
      setPrs(data.pulls || []);
    } catch (err) {
      setPrsError(err instanceof Error ? err.message : 'Unable to fetch pull requests.');
    } finally {
      setLoadingPrs(false);
    }
  }, []);

  useEffect(() => {
    if (selectedRepo) {
      void loadPullRequests(selectedRepo, prState);
    }
  }, [selectedRepo, prState, loadPullRequests]);

  const runAiReview = useCallback(async (repoFullName: string, prNumber: number) => {
    setLoadingReview(true);
    setReviewError(null);
    try {
      const resp = await fetch('/api/pr/review', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoFullName, prNumber }),
      });
      const data = (await resp.json()) as PullRequestAiReview & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not generate AI PR review.');
      setReview(data);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to run AI review.');
    } finally {
      setLoadingReview(false);
    }
  }, []);

  const handleSelectPr = async (prNumber: number) => {
    if (!selectedRepo.includes('/')) return;
    const [owner, repo] = selectedRepo.split('/');
    setSelectedPrNum(prNumber);
    setDetail(null);
    setDetailError(null);
    setReview(null);
    setReviewError(null);
    setCheckedItems({});
    setExpandedFiles({});
    setLoadingDetail(true);

    try {
      const resp = await fetch(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}`,
        { credentials: 'include' },
      );
      const data = (await resp.json()) as PullRequestDetail & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not load PR details.');
      setDetail(data);

      // Expand CI/workflow files by default for quick inspection
      const initialExpanded: Record<string, boolean> = {};
      data.files.forEach((f) => {
        if (f.isCiOrConfig && f.patch) {
          initialExpanded[f.filename] = true;
        }
      });
      setExpandedFiles(initialExpanded);

      void runAiReview(selectedRepo, prNumber);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to load pull request.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const filteredPrs = useMemo(() => {
    const q = prQuery.trim().toLowerCase();
    if (!q) return prs;
    return prs.filter(
      (pr) =>
        pr.title.toLowerCase().includes(q) ||
        String(pr.number).includes(q) ||
        pr.userLogin.toLowerCase().includes(q) ||
        pr.headRef.toLowerCase().includes(q),
    );
  }, [prs, prQuery]);

  return (
    <div className="max-w-7xl mx-auto px-6 lg:px-10 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E2E8F0]">
        <div>
          <p className="text-xs font-medium text-[#64748B] mb-1">
            GitHub Diff Summary · CI Risk Flags · QA Checklist
          </p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-[#0F172A]">
            Pull Request Reviewer
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            value={selectedRepo}
            onChange={(e) => setSelectedRepo(e.target.value)}
            className="text-xs font-mono border border-[#CBD5E1] bg-white rounded-lg px-3 py-2 text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] max-w-xs"
          >
            {repos.length === 0 ? (
              <option value="">No repositories</option>
            ) : (
              repos.map((r) => (
                <option key={r.id} value={r.fullName}>
                  {r.fullName}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={() => void loadPullRequests(selectedRepo, prState)}
            disabled={loadingPrs || !selectedRepo}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPrs ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Main Two-Column Review Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: PR List */}
        <section className="lg:col-span-4 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="p-3.5 border-b border-[#E2E8F0] space-y-2.5">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70 w-full">
              {(['open', 'closed', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPrState(st)}
                  className={`flex-1 py-1 text-[11px] font-medium rounded-md capitalize transition-colors ${
                    prState === st
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
              <input
                type="text"
                value={prQuery}
                onChange={(e) => setPrQuery(e.target.value)}
                placeholder="Filter by # or title..."
                className="text-xs bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none w-full"
              />
            </div>
          </div>

          <div className="max-h-[600px] overflow-y-auto divide-y divide-[#F1F5F9]">
            {prsError ? (
              <div className="p-5 text-xs text-[#B91C1C]">{prsError}</div>
            ) : loadingPrs ? (
              <div className="p-6 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                <span>Loading pull requests...</span>
              </div>
            ) : filteredPrs.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">
                No {prState === 'all' ? '' : `${prState} `}pull requests found in this repository.
              </div>
            ) : (
              filteredPrs.map((pr) => {
                const active = selectedPrNum === pr.number;
                return (
                  <button
                    key={pr.number}
                    type="button"
                    onClick={() => void handleSelectPr(pr.number)}
                    className={`w-full text-left px-4 py-3.5 transition-colors space-y-1.5 ${
                      active ? 'bg-[#EFF6FF]/70' : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-xs font-semibold leading-snug line-clamp-2 ${
                          active ? 'text-[#1D4ED8]' : 'text-[#0F172A]'
                        }`}
                      >
                        #{pr.number} {pr.title}
                      </p>
                      {pr.draft && (
                        <span className="text-[10px] font-medium text-[#64748B] shrink-0">
                          Draft
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#64748B] font-mono truncate">
                      {pr.headRef} → {pr.baseRef}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                      <span>
                        @{pr.userLogin} · {pr.merged ? 'Merged' : pr.state}
                      </span>
                      <span className="tabular-nums">{formatRelativeTime(pr.updatedAt)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right: PR Detail & AI QA Review */}
        <section className="lg:col-span-8 space-y-5 min-w-0">
          {!selectedPrNum && !loadingDetail ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-white px-8 py-20 flex flex-col items-center justify-center text-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#1D4ED8]">
                <GitPullRequest className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-sm">
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Select a pull request to review
                </h2>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  TestBench reads the live diff, flags risky CI/CD workflow changes, highlights
                  missing tests, and builds a QA checklist.
                </p>
              </div>
            </div>
          ) : loadingDetail ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-12 flex items-center justify-center gap-2.5 text-xs text-[#64748B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
              <span>Fetching PR diff, changed files, and CI check runs...</span>
            </div>
          ) : detailError ? (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 flex items-start gap-2.5 text-xs text-[#991B1B]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{detailError}</span>
            </div>
          ) : detail ? (
            <>
              {/* PR Header Summary */}
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="space-y-1 min-w-0">
                    <h2 className="text-base font-semibold text-[#0F172A] leading-snug">
                      #{detail.pr.number} {detail.pr.title}
                    </h2>
                    <p className="text-xs text-[#64748B] font-mono tabular-nums">
                      @{detail.pr.userLogin} · {detail.pr.headRef} → {detail.pr.baseRef} ·{' '}
                      <span className="text-[#15803D]">+{detail.pr.additions ?? 0}</span> /{' '}
                      <span className="text-[#B91C1C]">-{detail.pr.deletions ?? 0}</span> across{' '}
                      {detail.pr.changedFiles ?? detail.files.length} files
                    </p>
                  </div>
                  <a
                    href={detail.pr.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] shrink-0"
                  >
                    <span>Open on GitHub</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                {/* Automated Risk Flags */}
                {detail.riskFlags.length > 0 && (
                  <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 space-y-1 text-xs text-[#92400E]">
                    <p className="font-semibold inline-flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Automated CI & QA risk flags</span>
                    </p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {detail.riskFlags.map((flag, idx) => (
                        <li key={idx}>{flag}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* CI Checks Strip */}
                {detail.checks.length > 0 && (
                  <div className="pt-2 border-t border-[#F1F5F9] flex flex-wrap gap-x-4 gap-y-1.5 text-[11px]">
                    {detail.checks.slice(0, 8).map((c, idx) => {
                      const failed =
                        c.conclusion === 'failure' || c.conclusion === 'timed_out' || c.conclusion === 'cancelled';
                      const passed = c.conclusion === 'success';
                      return (
                        <a
                          key={idx}
                          href={c.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={`inline-flex items-center gap-1 hover:underline ${
                            failed
                              ? 'text-[#B91C1C] font-medium'
                              : passed
                                ? 'text-[#15803D]'
                                : 'text-[#64748B]'
                          }`}
                        >
                          {failed ? (
                            <XCircle className="w-3 h-3" />
                          ) : passed ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Loader2 className="w-3 h-3" />
                          )}
                          <span>{c.name}</span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* AI Review Card */}
              <section className="rounded-xl border border-[#BFDBFE] bg-white p-5 lg:p-6 space-y-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-3 flex-wrap">
                    <p className="text-xs font-semibold text-[#1D4ED8]">
                      AI PR & CI risk review
                    </p>
                    {review && (
                      <>
                        <RiskLevelLabel level={review.riskLevel} />
                        <VerdictLabel verdict={review.verdict} />
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void runAiReview(selectedRepo, detail.pr.number)}
                    disabled={loadingReview}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingReview ? 'animate-spin' : ''}`} />
                    <span>Re-review</span>
                  </button>
                </div>

                {loadingReview && !review ? (
                  <div className="flex items-center gap-2 text-xs text-[#64748B]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                    <span>Summarizing diff, auditing workflow changes, and building QA checklist...</span>
                  </div>
                ) : reviewError ? (
                  <p className="text-xs text-[#B91C1C]">{reviewError}</p>
                ) : review ? (
                  <div className="space-y-5 pt-3 border-t border-[#F1F5F9] text-xs">
                    <p className="text-sm text-[#1E293B] leading-relaxed">{review.summary}</p>

                    {/* Risky CI Changes */}
                    {review.ciRisks.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="font-semibold text-[#0F172A]">Risky CI / config changes</h3>
                        <div className="divide-y divide-[#F1F5F9] border border-[#FDE68A] rounded-lg overflow-hidden">
                          {review.ciRisks.map((ci, i) => (
                            <div key={i} className="p-3 bg-[#FFFBEB]/60 flex items-start gap-3">
                              <span
                                className={`font-semibold shrink-0 w-14 ${
                                  ci.risk === 'High'
                                    ? 'text-[#B91C1C]'
                                    : ci.risk === 'Medium'
                                      ? 'text-[#B45309]'
                                      : 'text-[#475569]'
                                }`}
                              >
                                {ci.risk}
                              </span>
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-mono font-medium text-[#0F172A] truncate">
                                  {ci.workflowFile}
                                </p>
                                <p className="text-[#475569] leading-relaxed">{ci.changeSummary}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Code & Quality Risks */}
                    {review.risks.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="font-semibold text-[#0F172A]">Identified risks</h3>
                        <div className="divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg overflow-hidden">
                          {review.risks.map((r, i) => (
                            <div key={i} className="p-3 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4 bg-white">
                              <span
                                className={`font-semibold shrink-0 sm:w-14 ${
                                  r.severity === 'High'
                                    ? 'text-[#B91C1C]'
                                    : r.severity === 'Medium'
                                      ? 'text-[#B45309]'
                                      : 'text-[#475569]'
                                }`}
                              >
                                {r.severity}
                              </span>
                              <div className="space-y-1 flex-1 min-w-0">
                                <p className="text-[#0F172A] font-medium">
                                  {r.category}{' '}
                                  <span className="font-mono font-normal text-[#64748B]">
                                    · {r.file}
                                  </span>
                                </p>
                                <p className="text-[#475569]">{r.issue}</p>
                                <p className="text-[#1E293B]">{r.recommendation}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {/* Key Changes */}
                      <div className="space-y-2">
                        <h3 className="font-semibold text-[#0F172A]">Key diff summary</h3>
                        <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                          {review.keyChanges.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>

                      {/* Missing Test Coverage */}
                      <div className="space-y-2">
                        <h3 className="font-semibold text-[#0F172A]">Missing test coverage</h3>
                        {review.missingTests.length === 0 ? (
                          <p className="text-[#15803D]">No obvious test gaps flagged.</p>
                        ) : (
                          <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                            {review.missingTests.map((t, i) => (
                              <li key={i}>{t}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    {/* Interactive QA Checklist */}
                    {review.qaChecklist.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-[#F1F5F9]">
                        <h3 className="font-semibold text-[#0F172A]">QA verification checklist</h3>
                        <div className="space-y-1.5">
                          {review.qaChecklist.map((item, i) => {
                            const checked = Boolean(checkedItems[i]);
                            return (
                              <label
                                key={i}
                                className="flex items-start gap-2.5 cursor-pointer text-[#334155] hover:text-[#0F172A]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setCheckedItems((prev) => ({ ...prev, [i]: !prev[i] }))
                                  }
                                  className="mt-0.5 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                                />
                                <span className={checked ? 'line-through text-[#94A3B8]' : ''}>
                                  {item}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </section>

              {/* Changed Files & Safe Diff Viewer */}
              <section className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    Changed files ({detail.files.length}
                    {detail.truncatedFiles ? '+' : ''})
                  </h2>
                  <span className="text-[11px] text-[#64748B]">
                    CI/config files auto-expanded
                  </span>
                </div>
                <div className="divide-y divide-[#F1F5F9]">
                  {detail.files.map((f) => {
                    const isOpen = Boolean(expandedFiles[f.filename]);
                    return (
                      <div key={f.filename}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFiles((prev) => ({
                              ...prev,
                              [f.filename]: !prev[f.filename],
                            }))
                          }
                          className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileCode2 className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                            <span className="font-mono text-[#0F172A] truncate">{f.filename}</span>
                            {f.isCiOrConfig && (
                              <span className="text-[10px] font-semibold text-[#B45309] shrink-0">
                                · CI/Config
                              </span>
                            )}
                            {f.isTestFile && (
                              <span className="text-[10px] font-semibold text-[#15803D] shrink-0">
                                · Test
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                            <span className="text-[#15803D]">+{f.additions}</span>
                            <span className="text-[#B91C1C]">-{f.deletions}</span>
                            {isOpen ? (
                              <ChevronUp className="w-3.5 h-3.5 text-[#64748B]" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
                            )}
                          </div>
                        </button>
                        {isOpen && (
                          <div className="px-5 pb-4">
                            {f.patch ? (
                              <DiffLines patch={f.patch} />
                            ) : (
                              <p className="text-xs text-[#64748B] italic">
                                Binary file or diff unavailable from GitHub.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
