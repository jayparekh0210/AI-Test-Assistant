import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Gauge,
  GitCompareArrows,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  PerfAiAnalysis,
  PerfComparisonAiAnalysis,
  PerfComparisonData,
  PerfReportData,
  PerfSchemaDetection,
} from '../types';
import {
  extractFileSample,
  parseAndAggregatePerfReport,
} from '../lib/perfParser';
import { buildPerfComparison } from '../lib/perfCompare';
import { formatDurationSec } from '../lib/formatters';
import { PerfComparisonView } from './PerfComparisonView';

type SortKey = 'p95Ms' | 'p99Ms' | 'tailSpikeRatio' | 'errorRate' | 'avgMs' | 'samples';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function VerdictBadge({ verdict }: { verdict: PerfAiAnalysis['verdict'] }) {
  if (verdict === 'Healthy') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
        <CheckCircle2 className="w-4 h-4" />
        <span>Healthy</span>
      </span>
    );
  }
  if (verdict === 'Critical') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C]">
        <XCircle className="w-4 h-4" />
        <span>Critical</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
      <AlertTriangle className="w-4 h-4" />
      <span>Needs Attention</span>
    </span>
  );
}

export function PerfTestAnalystView() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compareInputRef = useRef<HTMLInputElement | null>(null);

  const [targetSlaMs, setTargetSlaMs] = useState<string>('1000');
  const [slaModified, setSlaModified] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'schema' | 'parsing' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  const [schema, setSchema] = useState<PerfSchemaDetection | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [report, setReport] = useState<PerfReportData | null>(null);

  const [aiAnalysis, setAiAnalysis] = useState<PerfAiAnalysis | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Compare mode state
  const [activeTab, setActiveTab] = useState<'single' | 'compare'>('single');
  const [comparePhase, setComparePhase] = useState<'idle' | 'schema' | 'parsing'>('idle');
  const [candidateSchema, setCandidateSchema] = useState<PerfSchemaDetection | null>(null);
  const [candidateReport, setCandidateReport] = useState<PerfReportData | null>(null);
  const [comparison, setComparison] = useState<PerfComparisonData | null>(null);
  const [compareAi, setCompareAi] = useState<PerfComparisonAiAnalysis | null>(null);
  const [loadingCompareAi, setLoadingCompareAi] = useState(false);
  const [compareAiError, setCompareAiError] = useState<string | null>(null);

  const [endpointQuery, setEndpointQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('p95Ms');

  const isDefaultSla = !slaModified && targetSlaMs.trim() === '1000';

  const runAiAnalysis = async (
    nextReport: PerfReportData,
    nextSchema: PerfSchemaDetection,
  ) => {
    setLoadingAi(true);
    setAiError(null);
    const slaNum = Number(targetSlaMs);
    const validSla = Number.isFinite(slaNum) && slaNum > 0;
    try {
      const resp = await fetch('/api/perf/analyze', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: nextReport,
          schema: nextSchema,
          targetSlaMs: validSla ? slaNum : 1000,
          isDefaultSla: !validSla || (!slaModified && slaNum === 1000),
        }),
      });
      const data = (await resp.json()) as PerfAiAnalysis & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not generate AI analysis.');
      setAiAnalysis(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI analysis.');
    } finally {
      setLoadingAi(false);
    }
  };

  const runCompareAiAnalysis = async (
    base: PerfReportData,
    cand: PerfReportData,
    comp: PerfComparisonData,
  ) => {
    setLoadingCompareAi(true);
    setCompareAiError(null);
    const slaNum = Number(targetSlaMs);
    const validSla = Number.isFinite(slaNum) && slaNum > 0;
    try {
      const resp = await fetch('/api/perf/compare-analyze', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseline: base,
          candidate: cand,
          comparison: comp,
          targetSlaMs: validSla ? slaNum : 1000,
          isDefaultSla: !validSla || (!slaModified && slaNum === 1000),
        }),
      });
      const data = (await resp.json()) as PerfComparisonAiAnalysis & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not generate comparison summary.');
      setCompareAi(data);
    } catch (err) {
      setCompareAiError(err instanceof Error ? err.message : 'Unable to generate comparison summary.');
    } finally {
      setLoadingCompareAi(false);
    }
  };

  const resetCompareState = () => {
    setActiveTab('single');
    setComparePhase('idle');
    setCandidateSchema(null);
    setCandidateReport(null);
    setComparison(null);
    setCompareAi(null);
    setCompareAiError(null);
  };

  const processFile = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setAiError(null);
    setAiAnalysis(null);
    setReport(null);
    setSchema(null);
    resetCompareState();

    if (file.size > 50 * 1024 * 1024) {
      setError('Please upload a results file under 50 MB.');
      return;
    }

    try {
      const text = await file.text();
      if (!text.trim()) {
        setError('The uploaded file is empty.');
        return;
      }

      // Phase 1: AI inspects sample to identify format, time units, and column/key mapping
      setPhase('schema');
      const sampleText = extractFileSample(text, 45, 6500);
      const schemaResp = await fetch('/api/perf/detect-schema', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          sampleText,
        }),
      });
      const detected = (await schemaResp.json()) as PerfSchemaDetection & { error?: string };
      if (!schemaResp.ok) {
        throw new Error(detected.error || 'Could not detect file schema.');
      }
      setSchema(detected);

      // Phase 2: Parse entire file accurately locally using AI-detected mapping
      setPhase('parsing');
      const aggregated = parseAndAggregatePerfReport(file.name, file.size, text, detected);
      setReport(aggregated);
      setPhase('done');

      // Phase 3: Kick off AI performance summary & improvement recommendations asynchronously
      void runAiAnalysis(aggregated, detected);
    } catch (err) {
      setPhase('idle');
      setError(err instanceof Error ? err.message : 'Failed to analyze the results file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const processCompareFile = async (file: File | null | undefined) => {
    if (!file || !report) return;
    setError(null);
    setCompareAiError(null);
    setCompareAi(null);

    if (file.size > 50 * 1024 * 1024) {
      setError('Please upload a comparison results file under 50 MB.');
      return;
    }

    try {
      const text = await file.text();
      if (!text.trim()) {
        setError('The comparison file is empty.');
        return;
      }

      setComparePhase('schema');
      const sampleText = extractFileSample(text, 45, 6500);
      const schemaResp = await fetch('/api/perf/detect-schema', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          sampleText,
        }),
      });
      const detected = (await schemaResp.json()) as PerfSchemaDetection & { error?: string };
      if (!schemaResp.ok) {
        throw new Error(detected.error || 'Could not detect comparison file schema.');
      }
      setCandidateSchema(detected);

      setComparePhase('parsing');
      const candReport = parseAndAggregatePerfReport(file.name, file.size, text, detected);
      const comp = buildPerfComparison(report, candReport);
      setCandidateReport(candReport);
      setComparison(comp);
      setComparePhase('idle');
      setActiveTab('compare');

      void runCompareAiAnalysis(report, candReport, comp);
    } catch (err) {
      setComparePhase('idle');
      setError(err instanceof Error ? err.message : 'Failed to parse the comparison file.');
    } finally {
      if (compareInputRef.current) compareInputRef.current.value = '';
    }
  };

  const handleSwapRuns = () => {
    if (!report || !schema || !candidateReport || !candidateSchema) return;
    const prevBase = report;
    const prevBaseSchema = schema;
    const prevCand = candidateReport;
    const prevCandSchema = candidateSchema;

    const swappedComp = buildPerfComparison(prevCand, prevBase);
    setReport(prevCand);
    setSchema(prevCandSchema);
    setCandidateReport(prevBase);
    setCandidateSchema(prevBaseSchema);
    setComparison(swappedComp);
    setAiAnalysis(null);
    setCompareAi(null);

    void runAiAnalysis(prevCand, prevCandSchema);
    void runCompareAiAnalysis(prevCand, prevBase, swappedComp);
  };

  const filteredEndpoints = useMemo(() => {
    if (!report) return [];
    const q = endpointQuery.trim().toLowerCase();
    const list = q
      ? report.endpoints.filter((e) => e.label.toLowerCase().includes(q))
      : [...report.endpoints];
    return list.sort((a, b) => b[sortBy] - a[sortBy]);
  }, [report, endpointQuery, sortBy]);

  const handleExportCsv = () => {
    if (!report) return;
    const header = [
      'Endpoint',
      'Samples',
      'Errors',
      'Error Rate (%)',
      'Avg (ms)',
      'Min (ms)',
      'P50 (ms)',
      'P90 (ms)',
      'P95 (ms)',
      'P99 (ms)',
      'Max (ms)',
      'Tail Spike (Max/P95)',
      'Error Status Codes',
      'Throughput (req/s)',
      'Avg Bytes',
    ];
    const rows = report.endpoints.map((ep) => [
      escapeCsvCell(ep.label),
      escapeCsvCell(ep.samples),
      escapeCsvCell(ep.errors),
      escapeCsvCell(ep.errorRate),
      escapeCsvCell(ep.avgMs),
      escapeCsvCell(ep.minMs),
      escapeCsvCell(ep.p50Ms),
      escapeCsvCell(ep.p90Ms),
      escapeCsvCell(ep.p95Ms),
      escapeCsvCell(ep.p99Ms),
      escapeCsvCell(ep.maxMs),
      escapeCsvCell(ep.tailSpikeRatio > 0 ? `${ep.tailSpikeRatio}x` : ''),
      escapeCsvCell(ep.errorStatusCodes.map((c) => `${c.code}x${c.count}`).join('; ')),
      escapeCsvCell(ep.throughputRps ?? ''),
      escapeCsvCell(ep.avgBytes ?? ''),
    ]);
    const csv = [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `perf-report-${report.fileName.replace(/\.[^.]+$/, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const activeSla = Number(targetSlaMs);
  const hasSla = Number.isFinite(activeSla) && activeSla > 0;

  return (
    <div className="max-w-6xl mx-auto px-6 lg:px-10 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E2E8F0]">
        <div>
          <p className="text-xs font-medium text-[#64748B] mb-1">
            JMeter JTL · k6 JSON · Locust CSV · Custom PT Results
          </p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-[#0F172A]">
            PerfTest Analyst
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs">
            <label htmlFor="pt-sla" className="text-[#64748B] whitespace-nowrap">
              Target P95 (ms){isDefaultSla ? ' · default' : ''}
            </label>
            <input
              id="pt-sla"
              type="number"
              min={1}
              value={targetSlaMs}
              onChange={(e) => {
                setSlaModified(true);
                setTargetSlaMs(e.target.value);
              }}
              className="w-16 font-mono text-[#0F172A] focus:outline-none text-right tabular-nums"
            />
          </div>

          {report && (
            <>
              <button
                type="button"
                onClick={() => compareInputRef.current?.click()}
                disabled={comparePhase !== 'idle' || phase === 'schema' || phase === 'parsing'}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] border border-[#BFDBFE] bg-[#EFF6FF] rounded-lg hover:bg-[#DBEAFE] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>
                  {comparePhase !== 'idle'
                    ? 'Comparing...'
                    : candidateReport
                      ? 'Compare other file'
                      : 'Compare with file'}
                </span>
              </button>
              <input
                ref={compareInputRef}
                type="file"
                accept=".jtl,.csv,.xml,.json,.ndjson,.tsv,.txt,.log"
                onChange={(e) => void processCompareFile(e.target.files?.[0])}
                className="hidden"
              />
            </>
          )}

          {report && activeTab === 'single' && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={phase === 'schema' || phase === 'parsing'}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{report ? 'Upload new file' : 'Upload results file'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jtl,.csv,.xml,.json,.ndjson,.tsv,.txt,.log"
            onChange={(e) => void processFile(e.target.files?.[0])}
            className="hidden"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
          <span>{error}</span>
        </div>
      )}

      {/* Upload Dropzone when idle */}
      {phase === 'idle' && !report && (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void processFile(e.dataTransfer.files?.[0]);
          }}
          className="w-full rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/30 transition-colors px-8 py-16 flex flex-col items-center justify-center text-center gap-3"
        >
          <div className="w-12 h-12 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#1D4ED8]">
            <Gauge className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Drop your JTL or performance results file
            </h2>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Accepts JMeter JTL (CSV or XML), k6 JSON/NDJSON, Locust CSV, or custom CSV/JSON/XML
              results. AI first detects the schema, then computes exact percentiles and an
              improvement plan.
            </p>
          </div>
          <span className="mt-1 text-xs font-semibold text-[#1D4ED8]">
            Browse files (up to 50 MB)
          </span>
        </button>
      )}

      {/* Loading Status */}
      {(phase === 'schema' || phase === 'parsing') && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-10 flex flex-col items-center justify-center text-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8]" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#0F172A]">
              {phase === 'schema'
                ? 'Analyzing file schema with AI...'
                : 'Computing percentiles & endpoint metrics...'}
            </p>
            <p className="text-xs text-[#64748B]">
              {phase === 'schema'
                ? 'Identifying format, response time units, and column/field mappings.'
                : `Detected ${schema?.detectedFormat || 'performance file'} — parsing full dataset locally.`}
            </p>
          </div>
        </div>
      )}

      {/* Comparison loading strip */}
      {comparePhase !== 'idle' && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 px-5 py-3.5 flex items-center gap-3 text-xs text-[#1E3A8A]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8] shrink-0" />
          <span>
            {comparePhase === 'schema'
              ? 'Detecting comparison file schema with AI...'
              : 'Parsing comparison file and computing deltas...'}
          </span>
        </div>
      )}

      {/* Mode Switcher when a comparison run is loaded */}
      {report && candidateReport && comparison && (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
            <button
              type="button"
              onClick={() => setActiveTab('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'single'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Single report ({report.fileName})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('compare')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                activeTab === 'compare'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>Comparison ({comparison.overallVerdict})</span>
            </button>
          </div>
        </div>
      )}

      {/* Comparison Report View */}
      {report && candidateReport && comparison && activeTab === 'compare' && (
        <PerfComparisonView
          baseline={report}
          candidate={candidateReport}
          comparison={comparison}
          aiAnalysis={compareAi}
          loadingAi={loadingCompareAi}
          aiError={compareAiError}
          activeSlaMs={hasSla ? activeSla : 1000}
          isDefaultSla={isDefaultSla}
          loadingCandidate={comparePhase !== 'idle'}
          onSwap={handleSwapRuns}
          onReplaceCandidate={() => compareInputRef.current?.click()}
          onReanalyze={() => void runCompareAiAnalysis(report, candidateReport, comparison)}
          onExit={resetCompareState}
        />
      )}

      {/* Populated Performance Report */}
      {report && schema && activeTab === 'single' && (
        <div className="space-y-6">
          {/* Schema Detection Strip */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMapping((v) => !v)}
              className="w-full px-5 py-3 flex items-center justify-between gap-4 text-left hover:bg-[#F8FAFC] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0 text-xs">
                <FileSpreadsheet className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                <span className="font-semibold text-[#0F172A] truncate">
                  {schema.detectedFormat}
                </span>
                <span className="text-[#64748B] truncate hidden sm:inline">
                  · {report.fileName} ({formatBytes(report.fileSizeBytes)}) · {schema.confidence} confidence · unit: {schema.timeUnit}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] shrink-0">
                <span>{showMapping ? 'Hide schema' : 'View schema'}</span>
                {showMapping ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </span>
            </button>
            {showMapping && (
              <div className="px-5 py-4 border-t border-[#F1F5F9] bg-[#F8FAFC] space-y-3 text-xs">
                <p className="text-[#475569]">{schema.summary}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {Object.entries(schema.mapping)
                    .filter(([, val]) => Boolean(val))
                    .map(([role, field]) => (
                      <div key={role} className="space-y-0.5">
                        <p className="text-[11px] text-[#64748B]">{role}</p>
                        <p className="font-mono text-[#0F172A] truncate">{field}</p>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>

          {report.warnings.length > 0 && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E] space-y-1">
              {report.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          {/* AI Executive Summary & Improvements */}
          <section className="rounded-xl border border-[#BFDBFE] bg-white p-5 lg:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="space-y-1">
                <div className="flex items-center gap-3 flex-wrap">
                  <p className="text-xs font-semibold text-[#1D4ED8]">
                    AI performance analysis
                  </p>
                  <span className="text-[11px] text-[#64748B]">
                    {hasSla
                      ? isDefaultSla
                        ? `(default ${activeSla}ms SLA)`
                        : `(custom ${activeSla}ms SLA)`
                      : '(default 1000ms SLA)'}
                  </span>
                  {aiAnalysis && <VerdictBadge verdict={aiAnalysis.verdict} />}
                </div>
                {aiAnalysis && (
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    {aiAnalysis.headline}
                  </h2>
                )}
              </div>
              <button
                type="button"
                onClick={() => void runAiAnalysis(report, schema)}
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
                <span>Generating bottleneck summary and improvement plan...</span>
              </div>
            ) : aiError ? (
              <p className="text-xs text-[#B91C1C]">{aiError}</p>
            ) : aiAnalysis ? (
              <div className="space-y-5 pt-3 border-t border-[#F1F5F9]">
                {/* Prioritized Improvements */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-[#0F172A]">
                    What needs to improve
                  </h3>
                  <div className="divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg overflow-hidden">
                    {aiAnalysis.improvements.map((imp, idx) => (
                      <div key={idx} className="p-3.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4 text-xs bg-white">
                        <span
                          className={`font-semibold whitespace-nowrap shrink-0 sm:w-20 ${
                            imp.priority === 'High'
                              ? 'text-[#B91C1C]'
                              : imp.priority === 'Medium'
                                ? 'text-[#B45309]'
                                : 'text-[#475569]'
                          }`}
                        >
                          {imp.priority}
                        </span>
                        <div className="space-y-1 flex-1 min-w-0">
                          <p className="font-semibold text-[#0F172A]">
                            {imp.area} — <span className="font-normal text-[#475569]">{imp.issue}</span>
                          </p>
                          <p className="text-[#334155] leading-relaxed">{imp.recommendation}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
                  <div className="space-y-2">
                    <h3 className="font-semibold text-[#0F172A]">Key observations</h3>
                    <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                      {aiAnalysis.observations.map((obs, idx) => (
                        <li key={idx}>{obs}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-2">
                    <h3 className="font-semibold text-[#0F172A]">Suggested follow-up tests</h3>
                    <ul className="space-y-1.5 text-[#475569] list-disc pl-4 leading-relaxed">
                      {aiAnalysis.nextTests.map((t, idx) => (
                        <li key={idx}>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Total samples</p>
              <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
                {report.totals.samples.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                {report.totals.passed.toLocaleString()} passed · {report.totals.failed.toLocaleString()} failed
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">Error rate</p>
              <p
                className={`text-2xl font-bold tabular-nums mt-1 ${
                  report.totals.errorRate >= 5
                    ? 'text-[#B91C1C]'
                    : report.totals.errorRate >= 1
                      ? 'text-[#B45309]'
                      : 'text-[#15803D]'
                }`}
              >
                {report.totals.errorRate}%
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                {report.totals.uniqueEndpoints} endpoint
                {report.totals.uniqueEndpoints === 1 ? '' : 's'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">P95 response time</p>
              <p
                className={`text-2xl font-bold tabular-nums mt-1 ${
                  hasSla && report.totals.p95Ms > activeSla ? 'text-[#B91C1C]' : 'text-[#0F172A]'
                }`}
              >
                {report.totals.p95Ms} ms
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                Avg {report.totals.avgMs} · P99 {report.totals.p99Ms} ms ·{' '}
                {hasSla
                  ? isDefaultSla
                    ? `default ${activeSla}ms SLA`
                    : `${activeSla}ms SLA`
                  : 'default 1000ms SLA'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
              <p className="text-xs text-[#64748B]">
                {report.concurrency.available ? 'Throughput & concurrency' : 'Throughput'}
              </p>
              <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">
                {report.totals.throughputRps !== null
                  ? `${report.totals.throughputRps} req/s`
                  : '—'}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                {report.concurrency.available
                  ? `VUs: ${report.concurrency.rampPattern} · ${formatDurationSec(report.durationSec)}`
                  : `Duration ${formatDurationSec(report.durationSec)} · ${formatBytes(report.totals.totalBytes)}`}
              </p>
            </div>
          </div>

          {report.concurrency.available && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#475569] tabular-nums">
              <span>
                <span className="font-semibold text-[#0F172A]">Concurrency profile:</span>{' '}
                {report.concurrency.rampPattern} VUs (peak threshold ≥{report.concurrency.peakThresholdThreads} VUs)
              </span>
              <span className="text-[#64748B]">
                Peak P95 <span className="font-mono text-[#0F172A]">{report.concurrency.peakP95Ms} ms</span>
                {' · '}Non-peak P95 <span className="font-mono text-[#0F172A]">{report.concurrency.nonPeakP95Ms} ms</span>
                {report.totals.failed > 0 && (
                  <>
                    {' · '}Errors: {report.concurrency.errorsDuringRampUp} ramp-up /{' '}
                    <span className="font-semibold text-[#B91C1C]">{report.concurrency.errorsAtPeak} peak</span> /{' '}
                    {report.concurrency.errorsDuringRampDown} ramp-down
                  </>
                )}
              </span>
            </div>
          )}

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">Response time trend</h2>
                <span className="text-xs text-[#64748B]">
                  {report.concurrency.available ? 'Avg, P95 (ms) & Max VUs' : 'Avg & P95 (ms)'}
                </span>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={report.timeline} margin={{ top: 4, right: report.concurrency.available ? 4 : 8, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      yAxisId="ms"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    {report.concurrency.available && (
                      <YAxis
                        yAxisId="vus"
                        orientation="right"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#B45309' }}
                        axisLine={false}
                        tickLine={false}
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      yAxisId="ms"
                      type="monotone"
                      dataKey="p95Ms"
                      name="P95 (ms)"
                      stroke="#1D4ED8"
                      fill="#EFF6FF"
                      strokeWidth={2}
                    />
                    <Area
                      yAxisId="ms"
                      type="monotone"
                      dataKey="avgMs"
                      name="Avg (ms)"
                      stroke="#0F172A"
                      fill="#F1F5F9"
                      strokeWidth={1.75}
                    />
                    {report.concurrency.available && (
                      <Line
                        yAxisId="vus"
                        type="monotone"
                        dataKey="maxThreads"
                        name="Max VUs"
                        stroke="#D97706"
                        strokeWidth={1.75}
                        strokeDasharray="4 3"
                        dot={false}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">Requests & errors</h2>
                <span className="text-xs text-[#64748B]">Per bucket</span>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.timeline} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      interval="preserveStartEnd"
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
                    <Bar dataKey="requests" name="Requests" fill="#64748B" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="errors" name="Errors" fill="#B91C1C" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Endpoint Breakdown Table */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Endpoint breakdown
              </h2>
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8]" />
                  <input
                    type="text"
                    value={endpointQuery}
                    onChange={(e) => setEndpointQuery(e.target.value)}
                    placeholder="Filter endpoints..."
                    className="text-xs bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none w-36"
                  />
                </div>
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70">
                  {(
                    [
                      { id: 'p95Ms', label: 'P95' },
                      { id: 'p99Ms', label: 'P99' },
                      { id: 'tailSpikeRatio', label: 'Spike' },
                      { id: 'errorRate', label: 'Err %' },
                      { id: 'avgMs', label: 'Avg' },
                      { id: 'samples', label: 'Samples' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSortBy(opt.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        sortBy === opt.id
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                    <th className="px-5 py-2.5">Endpoint / Transaction</th>
                    <th className="px-3.5 py-2.5 text-right">Samples</th>
                    <th className="px-3.5 py-2.5 text-right">Error %</th>
                    <th className="px-3.5 py-2.5 text-right">Avg</th>
                    <th className="px-3.5 py-2.5 text-right">P50</th>
                    <th className="px-3.5 py-2.5 text-right">P90</th>
                    <th className="px-3.5 py-2.5 text-right">P95</th>
                    <th className="px-3.5 py-2.5 text-right">P99</th>
                    <th className="px-3.5 py-2.5 text-right">Max</th>
                    <th className="px-3.5 py-2.5 text-right">Max/P95</th>
                    <th className="px-5 py-2.5 text-right">req/s</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs tabular-nums">
                  {filteredEndpoints.map((ep) => {
                    const slaBreach = hasSla && ep.p95Ms > activeSla;
                    return (
                      <tr key={ep.label} className="hover:bg-[#F8FAFC]">
                        <td className="px-5 py-3 max-w-xs">
                          <p className="font-medium text-[#0F172A] truncate font-mono">
                            {ep.label}
                          </p>
                          {ep.errorStatusCodes.length > 0 && (
                            <p className="text-[11px] text-[#B91C1C] mt-0.5 font-mono">
                              {ep.errorStatusCodes
                                .map((c) => `HTTP ${c.code} ×${c.count}`)
                                .join(' · ')}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right text-[#475569]">
                          {ep.samples.toLocaleString()}
                        </td>
                        <td
                          className={`px-3.5 py-3 text-right font-medium ${
                            ep.errorRate >= 5
                              ? 'text-[#B91C1C]'
                              : ep.errorRate > 0
                                ? 'text-[#B45309]'
                                : 'text-[#15803D]'
                          }`}
                        >
                          {ep.errorRate}%
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono text-[#475569]">
                          {ep.avgMs}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono text-[#475569]">
                          {ep.p50Ms}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono text-[#475569]">
                          {ep.p90Ms}
                        </td>
                        <td
                          className={`px-3.5 py-3 text-right font-mono font-semibold ${
                            slaBreach ? 'text-[#B91C1C]' : 'text-[#0F172A]'
                          }`}
                        >
                          {ep.p95Ms}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono text-[#475569]">
                          {ep.p99Ms}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono text-[#64748B]">
                          {ep.maxMs}
                        </td>
                        <td
                          className={`px-3.5 py-3 text-right font-mono ${
                            ep.hasTailSpike ? 'font-semibold text-[#B45309]' : 'text-[#64748B]'
                          }`}
                        >
                          {ep.tailSpikeRatio > 0 ? `${ep.tailSpikeRatio}×` : '—'}
                          {ep.hasTailSpike && (
                            <span className="block text-[10px] font-sans font-medium text-[#B45309]">
                              tail spike
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-[#64748B]">
                          {ep.throughputRps ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Status Codes & Top Errors */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-semibold text-[#0F172A]">Response codes</h2>
              </div>
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <tbody className="divide-y divide-[#F1F5F9]">
                  {report.statusCodes.map((sc) => (
                    <tr key={sc.code}>
                      <td className="px-5 py-2.5 font-mono font-medium text-[#0F172A]">
                        {sc.code}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#475569]">
                        {sc.count.toLocaleString()}
                      </td>
                      <td className="px-5 py-2.5 text-right text-[#64748B] w-20">
                        {sc.sharePct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-semibold text-[#0F172A]">Top errors</h2>
              </div>
              {report.topErrors.length === 0 ? (
                <div className="p-6 text-xs text-[#15803D]">
                  No failed samples recorded in this results file.
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9] text-xs">
                  {report.topErrors.map((err, i) => (
                    <div key={i} className="px-5 py-3 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-mono font-medium text-[#0F172A] truncate">
                            {err.label}
                          </p>
                          <span className="text-[11px] font-mono font-semibold text-[#B91C1C]">
                            · HTTP {err.responseCode}
                          </span>
                          {(err.phaseSummary || err.avgThreadsAtError !== null) && (
                            <span className="text-[11px] text-[#64748B] tabular-nums">
                              · {[err.phaseSummary, err.avgThreadsAtError !== null ? `~${err.avgThreadsAtError} VUs` : ''].filter(Boolean).join(', ')}
                            </span>
                          )}
                        </div>
                        <p className="text-[#B91C1C] mt-0.5 break-words">{err.message}</p>
                      </div>
                      <span className="font-mono font-semibold text-[#B91C1C] tabular-nums shrink-0">
                        ×{err.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
