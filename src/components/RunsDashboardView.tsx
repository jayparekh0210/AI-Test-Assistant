import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  GitBranch,
  Loader2,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  RepoSummary,
  ReportRange,
  RunsReportAiSummary,
  RunsReportResponse,
} from '../types';
import {
  formatDurationSec,
  formatRelativeTime,
  getRunStatusDisplay,
  safeExternalUrl,
} from '../lib/formatters';

interface RunsDashboardViewProps {
  repos: RepoSummary[];
  defaultRepoFullName: string | null;
}

const RANGE_OPTIONS: Array<{ id: ReportRange; label: string }> = [
  { id: '1d', label: '1d' },
  { id: '7d', label: '7d' },
  { id: '1m', label: '1m' },
];

const MAX_SELECTED_REPOS = 10;

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function StatusText({ status, conclusion }: { status: string; conclusion: string | null }) {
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

export function RunsDashboardView({ repos, defaultRepoFullName }: RunsDashboardViewProps) {
  const [selectedRepos, setSelectedRepos] = useState<string[]>(() => {
    if (defaultRepoFullName) return [defaultRepoFullName];
    return repos.slice(0, 3).map((r) => r.fullName);
  });
  const [range, setRange] = useState<ReportRange>('7d');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [repoFilter, setRepoFilter] = useState('');

  const [report, setReport] = useState<RunsReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [aiSummary, setAiSummary] = useState<RunsReportAiSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [expandedRepos, setExpandedRepos] = useState<Set<string>>(new Set());

  // Initialize default selection once repos finish loading
  useEffect(() => {
    if (selectedRepos.length === 0 && repos.length > 0) {
      setSelectedRepos(
        defaultRepoFullName ? [defaultRepoFullName] : repos.slice(0, 3).map((r) => r.fullName),
      );
    }
  }, [repos, defaultRepoFullName, selectedRepos.length]);

  const fetchAiSummary = useCallback(async (targetReport: RunsReportResponse) => {
    setLoadingSummary(true);
    setSummaryError(null);
    try {
      const resp = await fetch('/api/reports/summary', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report: targetReport }),
      });
      const data = (await resp.json()) as RunsReportAiSummary & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not generate AI summary.');
      setAiSummary(data);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to generate AI summary.');
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  const generateReport = useCallback(
    async (reposOverride?: string[], rangeOverride?: ReportRange) => {
      const targetRepos = reposOverride ?? selectedRepos;
      const targetRange = rangeOverride ?? range;
      if (targetRepos.length === 0) {
        setReportError('Select at least one repository to generate a report.');
        return;
      }

      setLoadingReport(true);
      setReportError(null);
      setAiSummary(null);
      setSummaryError(null);
      setPickerOpen(false);

      try {
        const resp = await fetch('/api/reports/runs', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repoFullNames: targetRepos,
            range: targetRange,
          }),
        });
        const data = (await resp.json()) as RunsReportResponse & { error?: string };
        if (!resp.ok) throw new Error(data.error || 'Could not generate report.');
        setReport(data);
        // Auto-expand first repo that has runs
        const firstActive = data.byRepo.find((r) => r.totalRuns > 0);
        setExpandedRepos(firstActive ? new Set([firstActive.repoFullName]) : new Set());

        // Kick off AI summary asynchronously so charts and tables show immediately
        void fetchAiSummary(data);
      } catch (err) {
        setReportError(err instanceof Error ? err.message : 'Failed to generate report.');
      } finally {
        setLoadingReport(false);
      }
    },
    [selectedRepos, range, fetchAiSummary],
  );

  // Auto-generate initial report once repos are available
  useEffect(() => {
    if (!report && !loadingReport && selectedRepos.length > 0 && repos.length > 0) {
      void generateReport(selectedRepos, range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos.length]);

  const toggleRepo = (fullName: string) => {
    setSelectedRepos((prev) => {
      if (prev.includes(fullName)) {
        return prev.filter((r) => r !== fullName);
      }
      if (prev.length >= MAX_SELECTED_REPOS) return prev;
      return [...prev, fullName];
    });
  };

  const toggleExpanded = (repoFullName: string) => {
    setExpandedRepos((prev) => {
      const next = new Set(prev);
      if (next.has(repoFullName)) next.delete(repoFullName);
      else next.add(repoFullName);
      return next;
    });
  };

  const filteredRepoOptions = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    return q
      ? repos.filter((r) => r.fullName.toLowerCase().includes(q))
      : repos;
  }, [repos, repoFilter]);

  const repoChartData = useMemo(() => {
    if (!report) return [];
    return report.byRepo.slice(0, 8).map((r) => ({
      name: r.repoFullName.split('/')[1] || r.repoFullName,
      fullName: r.repoFullName,
      Succeeded: r.succeeded,
      Failed: r.failed,
      Other: r.running + r.other,
    }));
  }, [report]);

  const handleExportCsv = () => {
    if (!report) return;
    const header = [
      'Repository',
      'Workflow',
      'Run Number',
      'Status',
      'Conclusion',
      'Branch',
      'Trigger',
      'Actor',
      'Duration (sec)',
      'Created At',
      'URL',
    ];
    const rows = report.byRepo.flatMap((group) =>
      group.runs.map((run) => [
        escapeCsvCell(group.repoFullName),
        escapeCsvCell(run.name),
        escapeCsvCell(run.runNumber),
        escapeCsvCell(run.status),
        escapeCsvCell(run.conclusion || ''),
        escapeCsvCell(run.headBranch),
        escapeCsvCell(run.event),
        escapeCsvCell(run.actorLogin),
        escapeCsvCell(run.durationSec ?? ''),
        escapeCsvCell(run.createdAt),
        escapeCsvCell(run.htmlUrl),
      ]),
    );
    const csv = [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `testbench-runs-${report.range}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-6xl mx-auto px-6 lg:px-10 py-8 space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 pb-6 border-b border-[#E2E8F0]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#64748B] mb-1">
              GitHub Actions Analytics · Grouped by Repository
            </p>
            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-[#0F172A]">
              Runs dashboard
            </h1>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Segmented Range Selector */}
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRange(opt.id);
                    if (selectedRepos.length > 0) {
                      void generateReport(selectedRepos, opt.id);
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    range === opt.id
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {report && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void generateReport()}
              disabled={loadingReport || selectedRepos.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {loadingReport ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Generate Report</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Repository Multi-Select Control */}
        <div className="relative">
          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
            >
              <GitBranch className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span className="tabular-nums">
                {selectedRepos.length === 0
                  ? 'Select repositories'
                  : `${selectedRepos.length} repo${selectedRepos.length === 1 ? '' : 's'} selected`}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
            </button>

            <span className="text-xs text-[#64748B] truncate max-w-2xl">
              {selectedRepos.join(' · ') || 'Choose up to 10 GitHub repositories to include in this report.'}
            </span>
          </div>

          {pickerOpen && (
            <div className="mt-2 rounded-xl border border-[#CBD5E1] bg-white shadow-sm overflow-hidden max-w-xl z-20 relative">
              <div className="px-3.5 py-2.5 border-b border-[#F1F5F9] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                <input
                  type="text"
                  value={repoFilter}
                  onChange={(e) => setRepoFilter(e.target.value)}
                  placeholder="Filter repositories..."
                  className="flex-1 text-xs bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setSelectedRepos(repos.slice(0, 5).map((r) => r.fullName))
                  }
                  className="text-[11px] font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                >
                  Top 5
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRepos([])}
                  className="text-[11px] font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap shrink-0"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto thin-scroll divide-y divide-[#F1F5F9]">
                {filteredRepoOptions.map((repo) => {
                  const checked = selectedRepos.includes(repo.fullName);
                  return (
                    <button
                      key={repo.id}
                      type="button"
                      onClick={() => toggleRepo(repo.fullName)}
                      className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <span className="font-mono text-xs text-[#0F172A] truncate">
                        {repo.fullName}
                      </span>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                            : 'border-[#CBD5E1] bg-white'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="px-3.5 py-2 border-t border-[#F1F5F9] bg-[#F8FAFC] flex items-center justify-between text-[11px] text-[#64748B]">
                <span className="tabular-nums">
                  {selectedRepos.length}/{MAX_SELECTED_REPOS} max
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    if (selectedRepos.length > 0) void generateReport();
                  }}
                  className="font-semibold text-[#1D4ED8] hover:underline"
                >
                  Apply & run report
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {reportError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
          <span>{reportError}</span>
        </div>
      )}

      {/* Empty State */}
      {!report && !loadingReport && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-12 text-center space-y-2">
          <BarChart3 className="w-7 h-7 text-[#94A3B8] mx-auto" />
          <p className="text-sm font-semibold text-[#0F172A]">No report generated yet</p>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            Select one or more GitHub repositories, choose a 1d, 7d, or 1m window, and click
            Generate Report to see grouped run metrics, charts, and an AI summary.
          </p>
        </div>
      )}

      {/* Loading Skeleton */}
      {loadingReport && !report && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-24 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
            ))}
          </div>
          <div className="h-64 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
        </div>
      )}

      {/* Populated Report */}
      {report && (
        <div className="space-y-6">
          {/* AI Executive Summary */}
          <section className="rounded-xl border border-[#BFDBFE] bg-white p-5 lg:p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#1D4ED8]">AI summary</p>
                {aiSummary && (
                  <h2 className="text-base font-semibold text-[#0F172A] mt-0.5">
                    {aiSummary.headline}
                  </h2>
                )}
              </div>
              <button
                type="button"
                onClick={() => void fetchAiSummary(report)}
                disabled={loadingSummary}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSummary ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {loadingSummary && !aiSummary ? (
              <div className="flex items-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                <span>Summarizing run trends and failures...</span>
              </div>
            ) : summaryError ? (
              <p className="text-xs text-[#B91C1C]">{summaryError}</p>
            ) : aiSummary ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs pt-2 border-t border-[#F1F5F9]">
                <div className="space-y-2">
                  <h3 className="font-semibold text-[#0F172A]">Key findings</h3>
                  <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                    {aiSummary.findings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-2">
                  <h3 className="font-semibold text-[#0F172A]">Recommended actions</h3>
                  <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                    {aiSummary.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </section>

          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Total runs</p>
              <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
                {report.totals.totalRuns}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                {report.totals.succeeded} passed · {report.totals.failed} failed
                {report.totals.running > 0 ? ` · ${report.totals.running} active` : ''}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Success rate</p>
              <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
                {report.totals.successRate !== null ? `${report.totals.successRate}%` : '—'}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">
                Across completed pass/fail runs
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Average duration</p>
              <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatDurationSec(report.totals.avgDurationSec)}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">
                {report.totals.reposWithRuns} active repo
                {report.totals.reposWithRuns === 1 ? '' : 's'} in {report.range}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Failed runs</p>
              <p
                className={`text-2xl font-bold tabular-nums mt-1 ${
                  report.totals.failed > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                }`}
              >
                {report.totals.failed}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 truncate font-mono">
                {report.totals.mostImpactedRepo
                  ? report.totals.mostImpactedRepo
                  : 'No failures in period'}
              </p>
            </div>
          </div>

          {/* Partial repo errors */}
          {report.errors.length > 0 && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E]">
              Some repositories could not be fetched:{' '}
              {report.errors.map((e) => `${e.repoFullName} (${e.message})`).join(', ')}
            </div>
          )}

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">Runs over time</h2>
                <span className="text-xs text-[#64748B]">
                  {report.range === '1d' ? 'Hourly · last 24h' : report.range === '7d' ? 'Daily · last 7d' : 'Daily · last 30d'}
                </span>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.timeline} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      interval={report.range === '1m' ? 4 : report.range === '1d' ? 3 : 0}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="succeeded" name="Succeeded" stackId="a" fill="#15803D" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="failed" name="Failed" stackId="a" fill="#B91C1C" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="other" name="Other" stackId="a" fill="#94A3B8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">Runs by repository</h2>
                <span className="text-xs text-[#64748B] tabular-nums">
                  {report.byRepo.length} selected
                </span>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={repoChartData}
                    layout="vertical"
                    margin={{ top: 4, right: 12, left: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={96}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="Succeeded" stackId="r" fill="#15803D" />
                    <Bar dataKey="Failed" stackId="r" fill="#B91C1C" />
                    <Bar dataKey="Other" stackId="r" fill="#94A3B8" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Grouped Runs by Repository Table */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Runs grouped by repository
              </h2>
              <span className="text-xs text-[#64748B]">
                Click a repository to inspect individual runs
              </span>
            </div>

            <div className="divide-y divide-[#E2E8F0]">
              {report.byRepo.map((group) => {
                const isOpen = expandedRepos.has(group.repoFullName);
                return (
                  <div key={group.repoFullName}>
                    <button
                      type="button"
                      onClick={() => toggleExpanded(group.repoFullName)}
                      className="w-full px-5 py-3.5 hover:bg-[#F8FAFC] transition-colors flex flex-wrap items-center justify-between gap-4 text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
                        )}
                        <span className="font-mono text-xs font-semibold text-[#0F172A] truncate">
                          {group.repoFullName}
                        </span>
                      </div>

                      <div className="flex items-center gap-5 text-xs tabular-nums flex-wrap">
                        <span className="text-[#475569]">
                          <strong className="text-[#0F172A] font-semibold">
                            {group.totalRuns}
                          </strong>{' '}
                          runs
                        </span>
                        <span className="text-[#15803D]">{group.succeeded} passed</span>
                        <span className={group.failed > 0 ? 'text-[#B91C1C]' : 'text-[#64748B]'}>
                          {group.failed} failed
                        </span>
                        <span className="text-[#0F172A] font-medium w-12 text-right">
                          {group.successRate !== null ? `${group.successRate}%` : '—'}
                        </span>
                        <span className="text-[#64748B] w-16 text-right">
                          {formatDurationSec(group.avgDurationSec)}
                        </span>
                        <span className="text-[#64748B] w-16 text-right">
                          {group.lastRunAt ? formatRelativeTime(group.lastRunAt) : '—'}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-[#F1F5F9] bg-[#F8FAFC]/60 overflow-x-auto">
                        {group.runs.length === 0 ? (
                          <p className="px-10 py-4 text-xs text-[#64748B]">
                            No workflow runs recorded in the selected {report.range} window.
                          </p>
                        ) : (
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                                <th className="px-5 py-2 pl-11">Workflow</th>
                                <th className="px-4 py-2">Status</th>
                                <th className="px-4 py-2">Branch</th>
                                <th className="px-4 py-2">Trigger</th>
                                <th className="px-4 py-2 text-right">Duration</th>
                                <th className="px-4 py-2 text-right">Started</th>
                                <th className="px-5 py-2 text-right">Link</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]/60 text-xs">
                              {group.runs.slice(0, 25).map((run) => {
                                const url = safeExternalUrl(run.htmlUrl);
                                return (
                                  <tr key={run.id} className="hover:bg-white transition-colors">
                                    <td className="px-5 py-2.5 pl-11 font-medium text-[#0F172A] whitespace-nowrap">
                                      {run.name}{' '}
                                      <span className="font-mono text-[#64748B] font-normal tabular-nums">
                                        #{run.runNumber}
                                      </span>
                                    </td>
                                    <td className="px-4 py-2.5 whitespace-nowrap">
                                      <StatusText status={run.status} conclusion={run.conclusion} />
                                    </td>
                                    <td className="px-4 py-2.5 font-mono text-[#475569] whitespace-nowrap">
                                      {run.headBranch}
                                    </td>
                                    <td className="px-4 py-2.5 text-[#64748B] whitespace-nowrap">
                                      {run.event.replace(/_/g, ' ')} · @{run.actorLogin}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums whitespace-nowrap">
                                      {formatDurationSec(run.durationSec)}
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-[#64748B] tabular-nums whitespace-nowrap">
                                      {formatRelativeTime(run.createdAt)}
                                    </td>
                                    <td className="px-5 py-2.5 text-right">
                                      {url ? (
                                        <a
                                          href={url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                                        >
                                          <span>Open</span>
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      ) : (
                                        <span className="text-[#94A3B8]">—</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Workflow Reliability Breakdown */}
          {report.byWorkflow.length > 0 && (
            <section className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Workflow reliability breakdown
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                      <th className="px-5 py-2.5">Workflow</th>
                      <th className="px-5 py-2.5">Repository</th>
                      <th className="px-5 py-2.5 text-right">Runs</th>
                      <th className="px-5 py-2.5 text-right">Passed</th>
                      <th className="px-5 py-2.5 text-right">Failed</th>
                      <th className="px-5 py-2.5 text-right">Pass rate</th>
                      <th className="px-5 py-2.5 text-right">Avg duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {report.byWorkflow.map((wf) => (
                      <tr
                        key={`${wf.repoFullName}::${wf.workflowName}`}
                        className="hover:bg-[#F8FAFC]"
                      >
                        <td className="px-5 py-3 font-medium text-[#0F172A]">
                          {wf.workflowName}
                        </td>
                        <td className="px-5 py-3 font-mono text-[#64748B]">
                          {wf.repoFullName}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-[#0F172A]">
                          {wf.totalRuns}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-[#15803D]">
                          {wf.succeeded}
                        </td>
                        <td
                          className={`px-5 py-3 text-right tabular-nums ${
                            wf.failed > 0 ? 'text-[#B91C1C] font-medium' : 'text-[#64748B]'
                          }`}
                        >
                          {wf.failed}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums font-medium text-[#0F172A]">
                          {wf.successRate !== null ? `${wf.successRate}%` : '—'}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums font-mono text-[#475569]">
                          {formatDurationSec(wf.avgDurationSec)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
