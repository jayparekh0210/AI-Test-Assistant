import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  Minus,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  PerfComparisonAiAnalysis,
  PerfComparisonData,
  PerfDeltaStatus,
  PerfReportData,
} from '../types';
import { formatDurationSec } from '../lib/formatters';

interface PerfComparisonViewProps {
  baseline: PerfReportData;
  candidate: PerfReportData;
  comparison: PerfComparisonData;
  aiAnalysis: PerfComparisonAiAnalysis | null;
  loadingAi: boolean;
  aiError: string | null;
  activeSlaMs: number;
  isDefaultSla: boolean;
  loadingCandidate: boolean;
  onSwap: () => void;
  onReplaceCandidate: () => void;
  onReanalyze: () => void;
  onExit: () => void;
}

type FilterMode = 'all' | 'degraded' | 'improved' | 'changed_endpoints';
type SortMode = 'worst' | 'best' | 'p95' | 'errDelta';
type ChartMetric = 'p95' | 'avg' | 'error' | 'vus';

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function formatSigned(val: number | null, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val}${suffix}`;
}

function VerdictLabel({ verdict }: { verdict: PerfComparisonData['overallVerdict'] }) {
  if (verdict === 'Improved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
        <TrendingDown className="w-4 h-4" />
        <span>Improved</span>
      </span>
    );
  }
  if (verdict === 'Degraded') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C]">
        <TrendingUp className="w-4 h-4" />
        <span>Degraded</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
      <AlertTriangle className="w-4 h-4" />
      <span>Mixed</span>
    </span>
  );
}

function StatusText({ status }: { status: PerfDeltaStatus }) {
  if (status === 'degraded') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B91C1C]">
        <ArrowUpRight className="w-3.5 h-3.5" />
        <span>Degraded</span>
      </span>
    );
  }
  if (status === 'improved') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
        <ArrowDownRight className="w-3.5 h-3.5" />
        <span>Improved</span>
      </span>
    );
  }
  if (status === 'added') {
    return <span className="text-[11px] font-semibold text-[#1D4ED8]">New</span>;
  }
  if (status === 'removed') {
    return <span className="text-[11px] font-semibold text-[#64748B]">Removed</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
      <Minus className="w-3 h-3" />
      <span>Unchanged</span>
    </span>
  );
}

export function PerfComparisonView({
  baseline,
  candidate,
  comparison,
  aiAnalysis,
  loadingAi,
  aiError,
  activeSlaMs,
  isDefaultSla,
  loadingCandidate,
  onSwap,
  onReplaceCandidate,
  onReanalyze,
  onExit,
}: PerfComparisonViewProps) {
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortMode, setSortMode] = useState<SortMode>('worst');
  const [query, setQuery] = useState('');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('p95');

  const hasVusData = baseline.concurrency.available || candidate.concurrency.available;
  const s = comparison.summary;

  const filteredEndpoints = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = comparison.endpoints.filter((ep) => {
      if (q && !ep.label.toLowerCase().includes(q)) return false;
      if (filterMode === 'degraded') return ep.status === 'degraded';
      if (filterMode === 'improved') return ep.status === 'improved';
      if (filterMode === 'changed_endpoints') {
        return ep.status === 'added' || ep.status === 'removed';
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'worst') {
        return (b.deltaP95Ms ?? -Infinity) - (a.deltaP95Ms ?? -Infinity);
      }
      if (sortMode === 'best') {
        return (a.deltaP95Ms ?? Infinity) - (b.deltaP95Ms ?? Infinity);
      }
      if (sortMode === 'errDelta') {
        return (b.deltaErrorRatePts ?? -Infinity) - (a.deltaErrorRatePts ?? -Infinity);
      }
      const candA = a.candidate?.p95Ms ?? a.baseline?.p95Ms ?? 0;
      const candB = b.candidate?.p95Ms ?? b.baseline?.p95Ms ?? 0;
      return candB - candA;
    });
  }, [comparison.endpoints, filterMode, sortMode, query]);

  const barData = useMemo(() => {
    return comparison.endpoints
      .filter((e) => e.baseline && e.candidate)
      .slice(0, 8)
      .map((e) => ({
        name: e.label.length > 20 ? `${e.label.slice(0, 18)}…` : e.label,
        fullName: e.label,
        baseline: e.baseline!.p95Ms,
        candidate: e.candidate!.p95Ms,
      }));
  }, [comparison.endpoints]);

  const handleExportCsv = () => {
    const header = [
      'Endpoint',
      'Status',
      'Baseline Samples',
      'Candidate Samples',
      'Baseline P95 (ms)',
      'Candidate P95 (ms)',
      'P95 Delta (ms)',
      'P95 Delta (%)',
      'Baseline P99 (ms)',
      'Candidate P99 (ms)',
      'Baseline Error (%)',
      'Candidate Error (%)',
      'Error Delta (pts)',
      'Baseline Tail Spike',
      'Candidate Tail Spike',
      'Baseline RPS',
      'Candidate RPS',
    ];
    const rows = comparison.endpoints.map((ep) => [
      escapeCsvCell(ep.label),
      escapeCsvCell(ep.status),
      escapeCsvCell(ep.baseline?.samples ?? ''),
      escapeCsvCell(ep.candidate?.samples ?? ''),
      escapeCsvCell(ep.baseline?.p95Ms ?? ''),
      escapeCsvCell(ep.candidate?.p95Ms ?? ''),
      escapeCsvCell(ep.deltaP95Ms ?? ''),
      escapeCsvCell(ep.deltaP95Pct ?? ''),
      escapeCsvCell(ep.baseline?.p99Ms ?? ''),
      escapeCsvCell(ep.candidate?.p99Ms ?? ''),
      escapeCsvCell(ep.baseline?.errorRate ?? ''),
      escapeCsvCell(ep.candidate?.errorRate ?? ''),
      escapeCsvCell(ep.deltaErrorRatePts ?? ''),
      escapeCsvCell(ep.baseline ? `${ep.baseline.tailSpikeRatio}x` : ''),
      escapeCsvCell(ep.candidate ? `${ep.candidate.tailSpikeRatio}x` : ''),
      escapeCsvCell(ep.baseline?.throughputRps ?? ''),
      escapeCsvCell(ep.candidate?.throughputRps ?? ''),
    ]);
    const csv = [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `perf-compare-${baseline.fileName.replace(/\.[^.]+$/, '')}-vs-${candidate.fileName.replace(/\.[^.]+$/, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const chartKeyConfig =
    chartMetric === 'avg'
      ? { baseKey: 'baselineAvgMs', candKey: 'candidateAvgMs', baseName: 'Baseline Avg (ms)', candName: 'Candidate Avg (ms)' }
      : chartMetric === 'error'
        ? { baseKey: 'baselineErrorRate', candKey: 'candidateErrorRate', baseName: 'Baseline Error %', candName: 'Candidate Error %' }
        : chartMetric === 'vus'
          ? { baseKey: 'baselineVus', candKey: 'candidateVus', baseName: 'Baseline Max VUs', candName: 'Candidate Max VUs' }
          : { baseKey: 'baselineP95Ms', candKey: 'candidateP95Ms', baseName: 'Baseline P95 (ms)', candName: 'Candidate P95 (ms)' };

  return (
    <div className="space-y-6">
      {/* Run Pair Control Bar */}
      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
          <span className="text-[#64748B]">
            Baseline:{' '}
            <span className="font-mono font-semibold text-[#0F172A]">{baseline.fileName}</span>
            <span className="text-[#94A3B8] tabular-nums"> ({baseline.totals.samples.toLocaleString()})</span>
          </span>
          <span className="text-[#94A3B8]">→</span>
          <span className="text-[#64748B]">
            Candidate:{' '}
            <span className="font-mono font-semibold text-[#1D4ED8]">{candidate.fileName}</span>
            <span className="text-[#94A3B8] tabular-nums"> ({candidate.totals.samples.toLocaleString()})</span>
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onSwap}
            disabled={loadingCandidate}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Swap runs</span>
          </button>
          <button
            type="button"
            onClick={onReplaceCandidate}
            disabled={loadingCandidate}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Change candidate</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close compare</span>
          </button>
        </div>
      </div>

      {/* AI Comparison Summary */}
      <section className="rounded-xl border border-[#BFDBFE] bg-white p-5 lg:p-6 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <div className="flex items-center gap-3 flex-wrap">
              <p className="text-xs font-semibold text-[#1D4ED8]">
                AI comparison analysis
              </p>
              <span className="text-[11px] text-[#64748B]">
                {isDefaultSla ? `(default ${activeSlaMs}ms SLA)` : `(custom ${activeSlaMs}ms SLA)`}
              </span>
              <VerdictLabel verdict={aiAnalysis?.verdict || comparison.overallVerdict} />
            </div>
            {aiAnalysis && (
              <h2 className="text-base font-semibold text-[#0F172A]">
                {aiAnalysis.headline}
              </h2>
            )}
          </div>
          <button
            type="button"
            onClick={onReanalyze}
            disabled={loadingAi}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingAi ? 'animate-spin' : ''}`} />
            <span>Re-analyze</span>
          </button>
        </div>

        {loadingAi && !aiAnalysis ? (
          <div className="flex items-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
            <span>Comparing latency shifts, errors, tail spikes, and concurrency profiles...</span>
          </div>
        ) : aiError ? (
          <p className="text-xs text-[#B91C1C]">{aiError}</p>
        ) : aiAnalysis ? (
          <div className="space-y-5 pt-3 border-t border-[#F1F5F9]">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4]/60 p-4 space-y-2">
                <h3 className="font-semibold text-[#15803D] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Improvements ({s.improvedEndpoints} endpoint{s.improvedEndpoints === 1 ? '' : 's'})</span>
                </h3>
                {aiAnalysis.wins.length === 0 ? (
                  <p className="text-[#475569]">No significant improvements detected.</p>
                ) : (
                  <ul className="space-y-1.5 text-[#1E293B] list-disc pl-4 leading-relaxed">
                    {aiAnalysis.wins.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 p-4 space-y-2">
                <h3 className="font-semibold text-[#B91C1C] inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Degradations ({s.degradedEndpoints} endpoint{s.degradedEndpoints === 1 ? '' : 's'})</span>
                </h3>
                {aiAnalysis.regressions.length === 0 ? (
                  <p className="text-[#475569]">No significant regressions detected.</p>
                ) : (
                  <ul className="space-y-1.5 text-[#1E293B] list-disc pl-4 leading-relaxed">
                    {aiAnalysis.regressions.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="space-y-2">
                <h3 className="font-semibold text-[#0F172A]">Key observations</h3>
                <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                  {aiAnalysis.observations.map((obs, i) => (
                    <li key={i}>{obs}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold text-[#0F172A]">Recommended next steps</h3>
                <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                  {aiAnalysis.recommendations.map((rec, i) => (
                    <li key={i}>{rec}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* 4-Card KPI Delta Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <p className="text-xs text-[#64748B]">P95 response time</p>
          <p className="text-2xl font-bold text-[#0F172A] mt-1">
            {candidate.totals.p95Ms} ms
          </p>
          <p
            className={`text-[11px] font-medium mt-1 ${
              s.p95DeltaMs > 0
                ? 'text-[#B91C1C]'
                : s.p95DeltaMs < 0
                  ? 'text-[#15803D]'
                  : 'text-[#64748B]'
            }`}
          >
            {baseline.totals.p95Ms} → {candidate.totals.p95Ms} ms ({formatSigned(s.p95DeltaMs, ' ms')}
            {s.p95DeltaPct !== null ? ` / ${formatSigned(s.p95DeltaPct, '%')}` : ''})
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <p className="text-xs text-[#64748B]">Error rate</p>
          <p className="text-2xl font-bold text-[#0F172A] mt-1">
            {candidate.totals.errorRate}%
          </p>
          <p
            className={`text-[11px] font-medium mt-1 ${
              s.errorRateDeltaPts > 0
                ? 'text-[#B91C1C]'
                : s.errorRateDeltaPts < 0
                  ? 'text-[#15803D]'
                  : 'text-[#64748B]'
            }`}
          >
            {baseline.totals.errorRate}% → {candidate.totals.errorRate}% (
            {formatSigned(s.errorRateDeltaPts, ' pts')} · {formatSigned(s.failedDelta)} failed)
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <p className="text-xs text-[#64748B]">P99 latency</p>
          <p className="text-2xl font-bold text-[#0F172A] mt-1">
            {candidate.totals.p99Ms} ms
          </p>
          <p
            className={`text-[11px] font-medium mt-1 ${
              s.p99DeltaMs > 0
                ? 'text-[#B91C1C]'
                : s.p99DeltaMs < 0
                  ? 'text-[#15803D]'
                  : 'text-[#64748B]'
            }`}
          >
            {baseline.totals.p99Ms} → {candidate.totals.p99Ms} ms ({formatSigned(s.p99DeltaMs, ' ms')}
            {s.p99DeltaPct !== null ? ` / ${formatSigned(s.p99DeltaPct, '%')}` : ''})
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <p className="text-xs text-[#64748B]">Throughput</p>
          <p className="text-2xl font-bold text-[#0F172A] mt-1">
            {candidate.totals.throughputRps !== null ? `${candidate.totals.throughputRps} req/s` : '—'}
          </p>
          <p
            className={`text-[11px] font-medium mt-1 ${
              (s.throughputDeltaRps ?? 0) > 0
                ? 'text-[#15803D]'
                : (s.throughputDeltaRps ?? 0) < 0
                  ? 'text-[#B91C1C]'
                  : 'text-[#64748B]'
            }`}
          >
            {baseline.totals.throughputRps !== null && candidate.totals.throughputRps !== null
              ? `${baseline.totals.throughputRps} → ${candidate.totals.throughputRps} (${formatSigned(s.throughputDeltaRps, ' req/s')})`
              : `${formatDurationSec(baseline.durationSec)} → ${formatDurationSec(candidate.durationSec)}`}
          </p>
        </div>
      </div>

      {/* Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Normalized run overlay</h2>
              <p className="text-[11px] text-[#64748B]">Aligned by run progress (0% → 100%)</p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
              {(
                [
                  { id: 'p95', label: 'P95' },
                  { id: 'avg', label: 'Avg' },
                  { id: 'error', label: 'Err %' },
                  ...(hasVusData ? [{ id: 'vus' as const, label: 'VUs' }] : []),
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChartMetric(m.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    chartMetric === m.id
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={comparison.timeline} margin={{ top: 4, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                <XAxis
                  dataKey="bucket"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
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
                <Line
                  type="monotone"
                  dataKey={chartKeyConfig.baseKey}
                  name={chartKeyConfig.baseName}
                  stroke="#64748B"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey={chartKeyConfig.candKey}
                  name={chartKeyConfig.candName}
                  stroke="#1D4ED8"
                  strokeWidth={2.25}
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">Endpoint P95 before vs. after</h2>
            <p className="text-[11px] text-[#64748B]">Top shared endpoints (ms)</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 4, right: 4, left: -12, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10, fill: '#64748B' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                  angle={-25}
                  textAnchor="end"
                  interval={0}
                />
                <YAxis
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
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Bar dataKey="baseline" name="Baseline P95" fill="#94A3B8" radius={[2, 2, 0, 0]} />
                <Bar dataKey="candidate" name="Candidate P95" fill="#1D4ED8" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Endpoint Delta Table */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-sm font-semibold text-[#0F172A]">Endpoint comparison</h2>
            <span className="text-[11px] text-[#64748B] tabular-nums">
              {s.degradedEndpoints} degraded · {s.improvedEndpoints} improved · {s.unchangedEndpoints} unchanged
              {s.addedEndpoints + s.removedEndpoints > 0
                ? ` · ${s.addedEndpoints} new / ${s.removedEndpoints} removed`
                : ''}
            </span>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <Search className="w-3.5 h-3.5 text-[#94A3B8]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter endpoints..."
                className="text-xs bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none w-32"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'degraded', label: 'Degraded' },
                  { id: 'improved', label: 'Improved' },
                  { id: 'changed_endpoints', label: 'New/Removed' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    filterMode === f.id
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="text-xs border border-[#E2E8F0] rounded-lg bg-white px-2 py-1.5 text-[#334155] focus:outline-none"
            >
              <option value="worst">Sort: Worst regression</option>
              <option value="best">Sort: Biggest improvement</option>
              <option value="p95">Sort: Highest P95</option>
              <option value="errDelta">Sort: Error % Δ</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                <th className="px-5 py-2.5">Endpoint</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">P95 (Base → New)</th>
                <th className="px-3.5 py-2.5 text-right">P95 Δ</th>
                <th className="px-3.5 py-2.5 text-right">P99 (Base → New)</th>
                <th className="px-3.5 py-2.5 text-right">Err % (Base → New)</th>
                <th className="px-3.5 py-2.5 text-right">Spike Δ</th>
                <th className="px-5 py-2.5 text-right">req/s Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs tabular-nums">
              {filteredEndpoints.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-6 text-center text-[#64748B]">
                    No endpoints match the current filter.
                  </td>
                </tr>
              ) : (
                filteredEndpoints.map((ep) => {
                  const p95Tone =
                    ep.deltaP95Ms === null
                      ? 'text-[#64748B]'
                      : ep.deltaP95Ms >= 25 && (ep.deltaP95Pct ?? 0) >= 10
                        ? 'text-[#B91C1C] font-semibold'
                        : ep.deltaP95Ms <= -25 && (ep.deltaP95Pct ?? 0) <= -10
                          ? 'text-[#15803D] font-semibold'
                          : 'text-[#475569]';
                  const errTone =
                    ep.deltaErrorRatePts === null
                      ? 'text-[#64748B]'
                      : ep.deltaErrorRatePts > 0
                        ? 'text-[#B91C1C] font-semibold'
                        : ep.deltaErrorRatePts < 0
                          ? 'text-[#15803D] font-semibold'
                          : 'text-[#64748B]';

                  return (
                    <tr key={ep.label} className="hover:bg-[#F8FAFC]">
                      <td className="px-5 py-3 max-w-xs">
                        <p className="font-mono font-medium text-[#0F172A] truncate">{ep.label}</p>
                        {(ep.hasNewErrors || ep.resolvedErrors) && (
                          <p
                            className={`text-[11px] mt-0.5 ${
                              ep.hasNewErrors ? 'text-[#B91C1C]' : 'text-[#15803D]'
                            }`}
                          >
                            {ep.hasNewErrors
                              ? `New errors: ${ep.candidate?.errorStatusCodes.map((c) => `HTTP ${c.code} ×${c.count}`).join(', ')}`
                              : 'Previous errors resolved'}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <StatusText status={ep.status} />
                      </td>
                      <td className="px-3.5 py-3 text-right font-mono text-[#475569] whitespace-nowrap">
                        {ep.baseline ? ep.baseline.p95Ms : '—'} → {ep.candidate ? ep.candidate.p95Ms : '—'}
                      </td>
                      <td className={`px-3.5 py-3 text-right font-mono whitespace-nowrap ${p95Tone}`}>
                        {ep.deltaP95Ms !== null ? (
                          <>
                            {formatSigned(ep.deltaP95Ms, ' ms')}
                            {ep.deltaP95Pct !== null && (
                              <span className="block text-[10px] font-normal">
                                {formatSigned(ep.deltaP95Pct, '%')}
                              </span>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3.5 py-3 text-right font-mono text-[#475569] whitespace-nowrap">
                        {ep.baseline ? ep.baseline.p99Ms : '—'} → {ep.candidate ? ep.candidate.p99Ms : '—'}
                      </td>
                      <td className={`px-3.5 py-3 text-right font-mono whitespace-nowrap ${errTone}`}>
                        {ep.baseline ? `${ep.baseline.errorRate}%` : '—'} →{' '}
                        {ep.candidate ? `${ep.candidate.errorRate}%` : '—'}
                        {ep.deltaErrorRatePts !== null && ep.deltaErrorRatePts !== 0 && (
                          <span className="block text-[10px]">
                            {formatSigned(ep.deltaErrorRatePts, ' pts')}
                          </span>
                        )}
                      </td>
                      <td
                        className={`px-3.5 py-3 text-right font-mono whitespace-nowrap ${
                          (ep.deltaTailSpikeRatio ?? 0) >= 1
                            ? 'text-[#B45309] font-semibold'
                            : (ep.deltaTailSpikeRatio ?? 0) <= -1
                              ? 'text-[#15803D] font-semibold'
                              : 'text-[#64748B]'
                        }`}
                      >
                        {ep.baseline && ep.candidate
                          ? `${ep.baseline.tailSpikeRatio}× → ${ep.candidate.tailSpikeRatio}×`
                          : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[#64748B] whitespace-nowrap">
                        {ep.deltaRps !== null ? formatSigned(ep.deltaRps) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Response Code Deltas & Concurrency Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0]">
            <h2 className="text-sm font-semibold text-[#0F172A]">Response code shifts</h2>
          </div>
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-medium">
                <th className="px-5 py-2">Code</th>
                <th className="px-3.5 py-2 text-right">Baseline</th>
                <th className="px-3.5 py-2 text-right">Candidate</th>
                <th className="px-5 py-2 text-right">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {comparison.statusCodeDeltas.map((sc) => {
                const isErrCode = /^([45]\d\d|err)/i.test(sc.code);
                const tone =
                  sc.delta === 0
                    ? 'text-[#64748B]'
                    : isErrCode
                      ? sc.delta > 0
                        ? 'text-[#B91C1C] font-semibold'
                        : 'text-[#15803D] font-semibold'
                      : 'text-[#0F172A]';
                return (
                  <tr key={sc.code}>
                    <td className="px-5 py-2.5 font-mono font-medium text-[#0F172A]">HTTP {sc.code}</td>
                    <td className="px-3.5 py-2.5 text-right text-[#475569]">{sc.baselineCount.toLocaleString()}</td>
                    <td className="px-3.5 py-2.5 text-right text-[#475569]">{sc.candidateCount.toLocaleString()}</td>
                    <td className={`px-5 py-2.5 text-right font-mono ${tone}`}>{formatSigned(sc.delta)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3 text-xs tabular-nums">
          <h2 className="text-sm font-semibold text-[#0F172A]">Load profile comparison</h2>
          <div className="grid grid-cols-2 gap-4">
            <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 space-y-1.5">
              <p className="font-semibold text-[#475569]">Baseline</p>
              <p className="text-[#0F172A]">Samples: {baseline.totals.samples.toLocaleString()}</p>
              <p className="text-[#0F172A]">Duration: {formatDurationSec(baseline.durationSec)}</p>
              <p className="text-[#0F172A]">
                VUs: {baseline.concurrency.available ? baseline.concurrency.rampPattern : 'N/A'}
              </p>
              {baseline.concurrency.available && (
                <p className="text-[#64748B]">
                  Peak P95: {baseline.concurrency.peakP95Ms} ms · Peak err: {baseline.concurrency.peakErrorRate}%
                </p>
              )}
            </div>

            <div className="rounded-lg bg-[#EFF6FF]/60 border border-[#BFDBFE] p-3.5 space-y-1.5">
              <p className="font-semibold text-[#1D4ED8]">Candidate</p>
              <p className="text-[#0F172A]">Samples: {candidate.totals.samples.toLocaleString()}</p>
              <p className="text-[#0F172A]">Duration: {formatDurationSec(candidate.durationSec)}</p>
              <p className="text-[#0F172A]">
                VUs: {candidate.concurrency.available ? candidate.concurrency.rampPattern : 'N/A'}
              </p>
              {candidate.concurrency.available && (
                <p className="text-[#64748B]">
                  Peak P95: {candidate.concurrency.peakP95Ms} ms · Peak err: {candidate.concurrency.peakErrorRate}%
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
