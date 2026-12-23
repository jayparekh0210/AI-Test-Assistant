import type {
  PerfComparisonData,
  PerfComparisonTimelinePoint,
  PerfDeltaStatus,
  PerfEndpointComparison,
  PerfReportData,
  PerfStatusCodeDelta,
  PerfTimelineBucket,
} from '../types';

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function pctChange(base: number, next: number): number | null {
  if (!Number.isFinite(base) || base <= 0) return null;
  return round1(((next - base) / base) * 100);
}

function sampleTimelineAt(list: PerfTimelineBucket[], t: number): PerfTimelineBucket | null {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  const idx = Math.min(list.length - 1, Math.max(0, Math.round(t * (list.length - 1))));
  return list[idx];
}

function classifyEndpointDelta(
  deltaP95Ms: number,
  deltaP95Pct: number | null,
  deltaErrorRatePts: number,
  baseErrors: number,
  candErrors: number,
): PerfDeltaStatus {
  const errWorsened = deltaErrorRatePts >= 0.5 || (baseErrors === 0 && candErrors > 0);
  const errImproved = deltaErrorRatePts <= -0.5 || (baseErrors > 0 && candErrors === 0);

  const latencyWorsened =
    (deltaP95Pct !== null && deltaP95Pct >= 10 && deltaP95Ms >= 25) ||
    deltaP95Ms >= 150;
  const latencyImproved =
    (deltaP95Pct !== null && deltaP95Pct <= -10 && deltaP95Ms <= -25) ||
    deltaP95Ms <= -150;

  if (errWorsened || (latencyWorsened && !errImproved)) {
    return 'degraded';
  }
  if (errImproved || (latencyImproved && !errWorsened)) {
    return 'improved';
  }
  return 'unchanged';
}

export function buildPerfComparison(
  baseline: PerfReportData,
  candidate: PerfReportData,
): PerfComparisonData {
  const baseMap = new Map(baseline.endpoints.map((e) => [e.label, e]));
  const candMap = new Map(candidate.endpoints.map((e) => [e.label, e]));
  const allLabels = Array.from(new Set([...baseMap.keys(), ...candMap.keys()]));

  let improvedEndpoints = 0;
  let degradedEndpoints = 0;
  let unchangedEndpoints = 0;
  let addedEndpoints = 0;
  let removedEndpoints = 0;

  const endpoints: PerfEndpointComparison[] = allLabels.map((label) => {
    const b = baseMap.get(label) ?? null;
    const c = candMap.get(label) ?? null;

    if (!b && c) {
      addedEndpoints += 1;
      return {
        label,
        status: 'added',
        baseline: null,
        candidate: c,
        deltaP95Ms: null,
        deltaP95Pct: null,
        deltaP99Ms: null,
        deltaP99Pct: null,
        deltaAvgMs: null,
        deltaAvgPct: null,
        deltaErrorRatePts: null,
        deltaRps: null,
        deltaTailSpikeRatio: null,
        hasNewErrors: c.errors > 0,
        resolvedErrors: false,
      };
    }

    if (b && !c) {
      removedEndpoints += 1;
      return {
        label,
        status: 'removed',
        baseline: b,
        candidate: null,
        deltaP95Ms: null,
        deltaP95Pct: null,
        deltaP99Ms: null,
        deltaP99Pct: null,
        deltaAvgMs: null,
        deltaAvgPct: null,
        deltaErrorRatePts: null,
        deltaRps: null,
        deltaTailSpikeRatio: null,
        hasNewErrors: false,
        resolvedErrors: b.errors > 0,
      };
    }

    const baseEp = b!;
    const candEp = c!;
    const deltaP95Ms = round1(candEp.p95Ms - baseEp.p95Ms);
    const deltaP95Pct = pctChange(baseEp.p95Ms, candEp.p95Ms);
    const deltaP99Ms = round1(candEp.p99Ms - baseEp.p99Ms);
    const deltaP99Pct = pctChange(baseEp.p99Ms, candEp.p99Ms);
    const deltaAvgMs = round1(candEp.avgMs - baseEp.avgMs);
    const deltaAvgPct = pctChange(baseEp.avgMs, candEp.avgMs);
    const deltaErrorRatePts = round1(candEp.errorRate - baseEp.errorRate);
    const deltaRps =
      baseEp.throughputRps !== null && candEp.throughputRps !== null
        ? round1(candEp.throughputRps - baseEp.throughputRps)
        : null;
    const deltaTailSpikeRatio = round1(candEp.tailSpikeRatio - baseEp.tailSpikeRatio);
    const status = classifyEndpointDelta(
      deltaP95Ms,
      deltaP95Pct,
      deltaErrorRatePts,
      baseEp.errors,
      candEp.errors,
    );

    if (status === 'improved') improvedEndpoints += 1;
    else if (status === 'degraded') degradedEndpoints += 1;
    else unchangedEndpoints += 1;

    return {
      label,
      status,
      baseline: baseEp,
      candidate: candEp,
      deltaP95Ms,
      deltaP95Pct,
      deltaP99Ms,
      deltaP99Pct,
      deltaAvgMs,
      deltaAvgPct,
      deltaErrorRatePts,
      deltaRps,
      deltaTailSpikeRatio,
      hasNewErrors: baseEp.errors === 0 && candEp.errors > 0,
      resolvedErrors: baseEp.errors > 0 && candEp.errors === 0,
    };
  });

  // Sort degraded first, then improved, then unchanged/added/removed
  const rank: Record<PerfDeltaStatus, number> = {
    degraded: 0,
    improved: 1,
    added: 2,
    removed: 3,
    unchanged: 4,
  };
  endpoints.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      Math.abs(b.deltaP95Ms ?? 0) - Math.abs(a.deltaP95Ms ?? 0),
  );

  // Align timelines over normalized run progress (0% -> 100%)
  const pointsCount = Math.max(
    6,
    Math.min(20, Math.max(baseline.timeline.length, candidate.timeline.length)),
  );
  const timeline: PerfComparisonTimelinePoint[] = [];
  for (let i = 0; i < pointsCount; i += 1) {
    const t = pointsCount === 1 ? 0 : i / (pointsCount - 1);
    const bPt = sampleTimelineAt(baseline.timeline, t);
    const cPt = sampleTimelineAt(candidate.timeline, t);
    timeline.push({
      bucket: `${Math.round(t * 100)}%`,
      baselineP95Ms: bPt?.p95Ms ?? 0,
      candidateP95Ms: cPt?.p95Ms ?? 0,
      baselineAvgMs: bPt?.avgMs ?? 0,
      candidateAvgMs: cPt?.avgMs ?? 0,
      baselineErrorRate: bPt?.errorRate ?? 0,
      candidateErrorRate: cPt?.errorRate ?? 0,
      baselineVus: bPt?.maxThreads ?? null,
      candidateVus: cPt?.maxThreads ?? null,
    });
  }

  // Response code delta table
  const baseCodes = new Map(baseline.statusCodes.map((s) => [s.code, s.count]));
  const candCodes = new Map(candidate.statusCodes.map((s) => [s.code, s.count]));
  const allCodes = Array.from(new Set([...baseCodes.keys(), ...candCodes.keys()]));
  const statusCodeDeltas: PerfStatusCodeDelta[] = allCodes
    .map((code) => {
      const bc = baseCodes.get(code) ?? 0;
      const cc = candCodes.get(code) ?? 0;
      return { code, baselineCount: bc, candidateCount: cc, delta: cc - bc };
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.candidateCount - a.candidateCount)
    .slice(0, 10);

  // Overall deltas & verdict
  const p95DeltaMs = round1(candidate.totals.p95Ms - baseline.totals.p95Ms);
  const p95DeltaPct = pctChange(baseline.totals.p95Ms, candidate.totals.p95Ms);
  const p99DeltaMs = round1(candidate.totals.p99Ms - baseline.totals.p99Ms);
  const p99DeltaPct = pctChange(baseline.totals.p99Ms, candidate.totals.p99Ms);
  const avgDeltaMs = round1(candidate.totals.avgMs - baseline.totals.avgMs);
  const avgDeltaPct = pctChange(baseline.totals.avgMs, candidate.totals.avgMs);
  const errorRateDeltaPts = round1(candidate.totals.errorRate - baseline.totals.errorRate);
  const failedDelta = candidate.totals.failed - baseline.totals.failed;
  const throughputDeltaRps =
    baseline.totals.throughputRps !== null && candidate.totals.throughputRps !== null
      ? round1(candidate.totals.throughputRps - baseline.totals.throughputRps)
      : null;
  const throughputDeltaPct =
    baseline.totals.throughputRps !== null && candidate.totals.throughputRps !== null
      ? pctChange(baseline.totals.throughputRps, candidate.totals.throughputRps)
      : null;

  const overallBad =
    errorRateDeltaPts >= 0.5 ||
    (p95DeltaPct !== null && p95DeltaPct >= 10 && p95DeltaMs >= 25);
  const overallGood =
    errorRateDeltaPts <= -0.5 ||
    (p95DeltaPct !== null && p95DeltaPct <= -10 && p95DeltaMs <= -25);

  let overallVerdict: 'Improved' | 'Mixed' | 'Degraded' = 'Mixed';
  if (overallBad && !overallGood && degradedEndpoints >= improvedEndpoints) {
    overallVerdict = 'Degraded';
  } else if (overallGood && !overallBad && improvedEndpoints >= degradedEndpoints) {
    overallVerdict = 'Improved';
  } else if (degradedEndpoints > 0 && improvedEndpoints === 0) {
    overallVerdict = 'Degraded';
  } else if (improvedEndpoints > 0 && degradedEndpoints === 0 && !overallBad) {
    overallVerdict = 'Improved';
  }

  return {
    baselineFileName: baseline.fileName,
    candidateFileName: candidate.fileName,
    generatedAt: new Date().toISOString(),
    overallVerdict,
    summary: {
      p95DeltaMs,
      p95DeltaPct,
      p99DeltaMs,
      p99DeltaPct,
      avgDeltaMs,
      avgDeltaPct,
      errorRateDeltaPts,
      failedDelta,
      throughputDeltaRps,
      throughputDeltaPct,
      improvedEndpoints,
      degradedEndpoints,
      unchangedEndpoints,
      addedEndpoints,
      removedEndpoints,
    },
    endpoints,
    timeline,
    statusCodeDeltas,
  };
}
