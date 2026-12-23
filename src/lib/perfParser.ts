import type {
  PerfConcurrencySummary,
  PerfEndpointMetric,
  PerfErrorItem,
  PerfReportData,
  PerfSchemaDetection,
  PerfStatusCodeItem,
  PerfTimeUnit,
  PerfTimelineBucket,
} from '../types';

interface NormalizedSample {
  label: string;
  elapsedMs: number;
  timestampMs: number | null;
  success: boolean;
  responseCode: string;
  bytes: number;
  latencyMs: number | null;
  allThreads: number | null;
  failureMessage: string;
}

function toMs(raw: number, unit: PerfTimeUnit): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  if (unit === 's') return raw * 1000;
  if (unit === 'us') return raw / 1000;
  return raw;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return Math.round(sorted[0] * 10) / 10;
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return Math.round(sorted[low] * 10) / 10;
  const val = sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
  return Math.round(val * 10) / 10;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function parseBoolSuccess(rawVal: string, responseCode: string): boolean {
  const lower = rawVal.trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'ok' || lower === 'pass' || lower === 'passed' || lower === 'success') {
    return true;
  }
  if (lower === 'false' || lower === '0' || lower === 'ko' || lower === 'fail' || lower === 'failed' || lower === 'error') {
    return false;
  }
  if (responseCode) {
    const num = Number(responseCode);
    if (Number.isFinite(num) && num >= 100 && num <= 599) {
      return num < 400;
    }
    if (/timeout|error|fail|exception/i.test(responseCode)) {
      return false;
    }
  }
  return true;
}

function parseTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    // Epoch seconds vs ms vs microseconds
    if (num > 1e14) return Math.round(num / 1000);
    if (num > 1e11) return Math.round(num);
    if (num > 1e8) return Math.round(num * 1000);
    return null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function findHeaderIndex(headers: string[], preferredName: string, fallbacks: string[]): number {
  const lowerHeaders = headers.map((h) => h.trim().toLowerCase());
  if (preferredName.trim()) {
    const exact = lowerHeaders.indexOf(preferredName.trim().toLowerCase());
    if (exact !== -1) return exact;
  }
  for (const fb of fallbacks) {
    const idx = lowerHeaders.indexOf(fb.toLowerCase());
    if (idx !== -1) return idx;
  }
  for (const fb of fallbacks) {
    const idx = lowerHeaders.findIndex((h) => h.includes(fb.toLowerCase()));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseCsvOrTsv(text: string, schema: PerfSchemaDetection): { samples: NormalizedSample[]; warnings: string[] } {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { samples: [], warnings: ['File has fewer than 2 non-empty lines.'] };
  }

  const delimiter =
    schema.delimiter === '\\t' || schema.fileKind === 'tsv'
      ? '\t'
      : schema.delimiter && schema.delimiter.length === 1
        ? schema.delimiter
        : lines[0].includes('\t') && !lines[0].includes(',')
          ? '\t'
          : ',';

  const headers = splitCsvLine(lines[0], delimiter);
  const m = schema.mapping;

  const idxLabel = findHeaderIndex(headers, m.label, ['label', 'name', 'endpoint', 'url', 'request', 'transaction']);
  const idxElapsed = findHeaderIndex(headers, m.elapsed, ['elapsed', 'response_time', 'responsetime', 'duration', 'average response time', 'avg', 'time']);
  const idxTs = findHeaderIndex(headers, m.timeStamp, ['timestamp', 'time_stamp', 'ts', 'start_time', 'date']);
  const idxSuccess = findHeaderIndex(headers, m.success, ['success', 'ok', 'status', 'passed']);
  const idxCode = findHeaderIndex(headers, m.responseCode, ['responsecode', 'response_code', 'status_code', 'code', 'rc', 'status']);
  const idxBytes = findHeaderIndex(headers, m.bytes, ['bytes', 'size', 'avg_size', 'average content size', 'received']);
  const idxLatency = findHeaderIndex(headers, m.latency, ['latency', 'ttfb', 'lt']);
  const idxThreads = findHeaderIndex(headers, m.allThreads || '', [
    'allthreads',
    'all_threads',
    'grpthreads',
    'grp_threads',
    'threads',
    'vus',
    'virtual_users',
    'concurrency',
    'users',
  ]);
  const idxFailure = findHeaderIndex(headers, m.failureMessage, ['failuremessage', 'failure_message', 'error', 'responsemessage', 'message']);

  // Support aggregate summary CSVs (like Locust stats.csv) where each row has a Request Count / Failure Count
  const idxCount = findHeaderIndex(headers, '', ['request count', 'requests', 'samples', '# samples', 'count']);
  const idxFailCount = findHeaderIndex(headers, '', ['failure count', 'failures', 'errors', 'ko']);
  const isAggregate = schema.isAggregateSummary || (idxCount !== -1 && idxTs === -1);

  if (idxElapsed === -1) {
    warnings.push('Could not match a numeric response-time column reliably; defaulting elapsed times to 0.');
  }

  const samples: NormalizedSample[] = [];
  const MAX_ROWS = 120000;
  const rowLimit = Math.min(lines.length, MAX_ROWS + 1);
  if (lines.length > MAX_ROWS + 1) {
    warnings.push(`Analyzed the first ${MAX_ROWS.toLocaleString()} rows for responsive browser performance.`);
  }

  for (let i = 1; i < rowLimit; i += 1) {
    const cols = splitCsvLine(lines[i], delimiter);
    if (cols.length < 2) continue;

    const label = (idxLabel !== -1 ? cols[idxLabel] : '') || 'Unnamed Request';
    if (label.toLowerCase() === 'aggregated' || label.toLowerCase() === 'total') continue;

    const rawElapsed = idxElapsed !== -1 ? Number(cols[idxElapsed]) : 0;
    const elapsedMs = toMs(Number.isFinite(rawElapsed) ? rawElapsed : 0, schema.timeUnit);
    const bytes = idxBytes !== -1 ? Number(cols[idxBytes]) || 0 : 0;
    const latencyRaw = idxLatency !== -1 ? Number(cols[idxLatency]) : NaN;
    const latencyMs = Number.isFinite(latencyRaw) ? toMs(latencyRaw, schema.timeUnit) : null;
    const threadsRaw = idxThreads !== -1 ? Number(cols[idxThreads]) : NaN;
    const allThreads = Number.isFinite(threadsRaw) && threadsRaw >= 0 ? threadsRaw : null;

    if (isAggregate && idxCount !== -1) {
      const totalCount = Math.max(0, Math.round(Number(cols[idxCount]) || 0));
      const failCount = idxFailCount !== -1 ? Math.max(0, Math.round(Number(cols[idxFailCount]) || 0)) : 0;
      // Cap expansion per row to keep memory compact for huge aggregate CSVs
      const expandFactor = totalCount > 200 ? 200 : totalCount;
      const failExpanded = totalCount > 0 ? Math.round((failCount / totalCount) * expandFactor) : 0;
      for (let j = 0; j < expandFactor; j += 1) {
        samples.push({
          label,
          elapsedMs,
          timestampMs: null,
          success: j >= failExpanded,
          responseCode: j >= failExpanded ? '200' : 'ERR',
          bytes,
          latencyMs,
          allThreads,
          failureMessage: j < failExpanded ? 'Failed request (aggregate summary)' : '',
        });
      }
      continue;
    }

    const responseCode = idxCode !== -1 ? cols[idxCode] || '' : '';
    const successRaw = idxSuccess !== -1 ? cols[idxSuccess] || '' : '';
    const success = parseBoolSuccess(successRaw, responseCode);
    const timestampMs = idxTs !== -1 ? parseTimestampMs(cols[idxTs] || '') : null;
    const failureMessage = idxFailure !== -1 ? (cols[idxFailure] || '').trim() : '';

    samples.push({
      label,
      elapsedMs,
      timestampMs,
      success,
      responseCode: responseCode || (success ? '200' : 'ERR'),
      bytes,
      latencyMs,
      allThreads,
      failureMessage: !success ? failureMessage || responseCode || 'Request failed' : '',
    });
  }

  return { samples, warnings };
}

function parseXmlJtl(text: string, schema: PerfSchemaDetection): { samples: NormalizedSample[]; warnings: string[] } {
  const warnings: string[] = [];
  const samples: NormalizedSample[] = [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'text/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    warnings.push('XML had minor formatting issues; extracted readable sample nodes.');
  }

  const nodes = doc.querySelectorAll('httpSample, sample');
  const m = schema.mapping;

  nodes.forEach((node) => {
    const getAttr = (primary: string, fallbacks: string[]) => {
      if (primary && node.hasAttribute(primary)) return node.getAttribute(primary) || '';
      for (const f of fallbacks) {
        if (node.hasAttribute(f)) return node.getAttribute(f) || '';
      }
      return '';
    };

    const label = getAttr(m.label, ['lb', 'label', 'name']) || 'Unnamed Sample';
    const rawElapsed = Number(getAttr(m.elapsed, ['t', 'elapsed', 'duration']) || 0);
    const rawLatency = Number(getAttr(m.latency, ['lt', 'latency']));
    const tsRaw = getAttr(m.timeStamp, ['ts', 'timeStamp', 'timestamp']);
    const rc = getAttr(m.responseCode, ['rc', 'responseCode']);
    const sRaw = getAttr(m.success, ['s', 'success']);
    const bytes = Number(getAttr(m.bytes, ['by', 'bytes']) || 0);
    const threadsRaw = Number(getAttr(m.allThreads || '', ['na', 'allThreads', 'ng', 'grpThreads', 'threads', 'vus']));
    const allThreads = Number.isFinite(threadsRaw) && threadsRaw > 0 ? threadsRaw : null;
    const success = parseBoolSuccess(sRaw, rc);

    const failureNode = node.querySelector('assertionResult > failureMessage');
    const rm = getAttr(m.failureMessage, ['rm', 'failureMessage']);
    const failureMessage = !success
      ? (failureNode?.textContent?.trim() || rm || rc || 'Assertion or HTTP failure')
      : '';

    samples.push({
      label,
      elapsedMs: toMs(Number.isFinite(rawElapsed) ? rawElapsed : 0, schema.timeUnit),
      timestampMs: parseTimestampMs(tsRaw),
      success,
      responseCode: rc || (success ? '200' : 'ERR'),
      bytes: Number.isFinite(bytes) ? bytes : 0,
      latencyMs: Number.isFinite(rawLatency) && rawLatency > 0 ? toMs(rawLatency, schema.timeUnit) : null,
      allThreads,
      failureMessage,
    });
  });

  if (samples.length === 0) {
    warnings.push('No <httpSample> or <sample> entries were found in the XML file.');
  }

  return { samples, warnings };
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  if (!path) return undefined;
  if (path in obj) return obj[path];
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function parseJsonOrNdjson(text: string, schema: PerfSchemaDetection): { samples: NormalizedSample[]; warnings: string[] } {
  const warnings: string[] = [];
  const samples: NormalizedSample[] = [];
  const m = schema.mapping;

  const trimmed = text.trim();
  let records: Array<Record<string, unknown>> = [];

  if (trimmed.startsWith('{') && trimmed.includes('\n{')) {
    // NDJSON (e.g. k6 --out json)
    const lines = trimmed.split(/\r?\n/);
    let lastKnownVus: number | null = null;
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        if (obj && typeof obj === 'object') {
          if (obj['type'] === 'Point' && obj['metric']) {
            if (obj['metric'] === 'vus' && obj['data'] && typeof obj['data'] === 'object') {
              const vVal = Number((obj['data'] as Record<string, unknown>)['value']);
              if (Number.isFinite(vVal) && vVal >= 0) {
                lastKnownVus = vVal;
              }
              continue;
            }
            if (obj['metric'] === 'http_req_duration' && obj['data'] && typeof obj['data'] === 'object') {
              const data = obj['data'] as Record<string, unknown>;
              const tags = (data['tags'] && typeof data['tags'] === 'object' ? data['tags'] : {}) as Record<string, unknown>;
              const status = String(tags['status'] ?? '');
              const label = String(tags['name'] || tags['url'] || 'http_req');
              const value = Number(data['value'] ?? 0);
              const ts = parseTimestampMs(String(data['time'] ?? ''));
              const ok = status ? Number(status) < 400 : true;
              samples.push({
                label,
                elapsedMs: toMs(Number.isFinite(value) ? value : 0, schema.timeUnit),
                timestampMs: ts,
                success: ok,
                responseCode: status || (ok ? '200' : 'ERR'),
                bytes: 0,
                latencyMs: null,
                allThreads: lastKnownVus,
                failureMessage: ok ? '' : `HTTP ${status}`,
              });
            }
            continue;
          }
          records.push(obj);
        }
      } catch {
        // Ignore unparseable NDJSON line
      }
    }
    if (samples.length > 0) return { samples, warnings };
  } else {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        records = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        // Handle Artillery / k6 summary JSON gracefully
        if (obj['metrics'] && typeof obj['metrics'] === 'object') {
          const metrics = obj['metrics'] as Record<string, Record<string, unknown>>;
          const dur = metrics['http_req_duration'];
          const durVals = (dur?.['values'] && typeof dur['values'] === 'object' ? dur['values'] : dur) as Record<string, unknown> | undefined;
          if (durVals) {
            const p50 = Number(durVals['med'] ?? durVals['avg'] ?? 0);
            const p90 = Number(durVals['p(90)'] ?? p50);
            const p95 = Number(durVals['p(95)'] ?? p90);
            const max = Number(durVals['max'] ?? p95);
            const min = Number(durVals['min'] ?? p50);
            const reqs = metrics['http_reqs'];
            const reqCount = Number(((reqs?.['values'] as Record<string, unknown> | undefined)?.['count']) ?? reqs?.['count'] ?? 100);
            const failed = metrics['http_req_failed'];
            const failRate = Number(((failed?.['values'] as Record<string, unknown> | undefined)?.['rate']) ?? 0);
            const vusMetric = metrics['vus_max'] || metrics['vus'];
            const vusMax = Number(
              ((vusMetric?.['values'] as Record<string, unknown> | undefined)?.['max']) ??
                ((vusMetric?.['values'] as Record<string, unknown> | undefined)?.['value']) ??
                NaN,
            );
            const allThreads = Number.isFinite(vusMax) && vusMax > 0 ? vusMax : null;
            const sampleCount = Math.min(Math.max(Math.round(reqCount), 10), 200);
            const failCount = Math.round(sampleCount * failRate);
            const approxValues = [min, p50, p50, p90, p95, max];
            for (let i = 0; i < sampleCount; i += 1) {
              const ms = toMs(approxValues[i % approxValues.length] || 0, schema.timeUnit);
              samples.push({
                label: 'http_req_duration (summary)',
                elapsedMs: ms,
                timestampMs: null,
                success: i >= failCount,
                responseCode: i >= failCount ? '200' : 'ERR',
                bytes: 0,
                latencyMs: null,
                allThreads,
                failureMessage: i < failCount ? 'Failed HTTP request' : '',
              });
            }
            warnings.push('Input is an aggregate k6 summary JSON; percentile profile was reconstructed from summary stats.');
            return { samples, warnings };
          }
        }
        // Look for first array property containing objects
        const arrProp = Object.values(obj).find(
          (v) => Array.isArray(v) && v.length > 0 && typeof v[0] === 'object',
        );
        if (Array.isArray(arrProp)) {
          records = arrProp.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
        }
      }
    } catch {
      warnings.push('Could not parse file as JSON.');
      return { samples: [], warnings };
    }
  }

  for (const rec of records.slice(0, 100000)) {
    const label = String(
      getNestedValue(rec, m.label) ?? rec['label'] ?? rec['name'] ?? rec['endpoint'] ?? rec['url'] ?? 'Unnamed',
    );
    const rawElapsed = Number(
      getNestedValue(rec, m.elapsed) ?? rec['elapsed'] ?? rec['duration'] ?? rec['responseTime'] ?? rec['latency'] ?? 0,
    );
    const codeRaw = String(
      getNestedValue(rec, m.responseCode) ?? rec['responseCode'] ?? rec['statusCode'] ?? rec['status'] ?? '',
    );
    const successRaw = String(
      getNestedValue(rec, m.success) ?? rec['success'] ?? rec['ok'] ?? '',
    );
    const success = parseBoolSuccess(successRaw, codeRaw);
    const tsRaw = String(
      getNestedValue(rec, m.timeStamp) ?? rec['timeStamp'] ?? rec['timestamp'] ?? rec['time'] ?? '',
    );
    const bytes = Number(getNestedValue(rec, m.bytes) ?? rec['bytes'] ?? rec['size'] ?? 0);
    const threadsRaw = Number(
      getNestedValue(rec, m.allThreads || '') ?? rec['allThreads'] ?? rec['vus'] ?? rec['threads'] ?? rec['concurrency'] ?? NaN,
    );
    const allThreads = Number.isFinite(threadsRaw) && threadsRaw >= 0 ? threadsRaw : null;
    const failMsg = String(getNestedValue(rec, m.failureMessage) ?? rec['error'] ?? rec['failureMessage'] ?? '');

    samples.push({
      label,
      elapsedMs: toMs(Number.isFinite(rawElapsed) ? rawElapsed : 0, schema.timeUnit),
      timestampMs: parseTimestampMs(tsRaw),
      success,
      responseCode: codeRaw || (success ? '200' : 'ERR'),
      bytes: Number.isFinite(bytes) ? bytes : 0,
      latencyMs: null,
      allThreads,
      failureMessage: !success ? failMsg || codeRaw || 'Request failed' : '',
    });
  }

  return { samples, warnings };
}

export function extractFileSample(text: string, maxLines = 45, maxChars = 6500): string {
  const lines = text.split(/\r?\n/).slice(0, maxLines).join('\n');
  return lines.slice(0, maxChars);
}

export function parseAndAggregatePerfReport(
  fileName: string,
  fileSizeBytes: number,
  text: string,
  schema: PerfSchemaDetection,
): PerfReportData {
  const trimmed = text.trimStart();
  let parsed: { samples: NormalizedSample[]; warnings: string[] };

  if (schema.fileKind === 'xml' || trimmed.startsWith('<?xml') || trimmed.startsWith('<testResults')) {
    parsed = parseXmlJtl(text, schema);
  } else if (
    schema.fileKind === 'json' ||
    schema.fileKind === 'ndjson' ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[')
  ) {
    parsed = parseJsonOrNdjson(text, schema);
  } else {
    parsed = parseCsvOrTsv(text, schema);
  }

  const { samples, warnings } = parsed;
  if (samples.length === 0) {
    throw new Error(
      warnings[0] || 'No performance sample rows could be extracted from this file.',
    );
  }

  // Overall stats
  const allElapsed = samples.map((s) => s.elapsedMs).sort((a, b) => a - b);
  const passed = samples.filter((s) => s.success).length;
  const failed = samples.length - passed;
  const sumElapsed = allElapsed.reduce((a, b) => a + b, 0);
  const totalBytes = samples.reduce((a, s) => a + (Number.isFinite(s.bytes) ? s.bytes : 0), 0);

  const latencies = samples
    .map((s) => s.latencyMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgLatencyMs =
    latencies.length > 0 ? round1(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;

  const validTimestamps = samples
    .map((s) => s.timestampMs)
    .filter((t): t is number => t !== null && Number.isFinite(t))
    .sort((a, b) => a - b);

  const durationSec =
    validTimestamps.length >= 2
      ? Math.max(1, round1((validTimestamps[validTimestamps.length - 1] - validTimestamps[0]) / 1000))
      : null;

  const overallRps = durationSec ? round1(samples.length / durationSec) : null;

  // Chronological order for concurrency phase analysis
  const orderedSamples =
    validTimestamps.length >= samples.length * 0.8
      ? [...samples].sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0))
      : samples;

  const samplesWithThreads = orderedSamples.filter(
    (s): s is NormalizedSample & { allThreads: number } =>
      s.allThreads !== null && Number.isFinite(s.allThreads),
  );

  let concurrency: PerfConcurrencySummary = {
    available: false,
    minThreads: 0,
    maxThreads: 0,
    avgThreads: 0,
    rampPattern: '',
    peakThresholdThreads: 0,
    peakSamples: 0,
    peakErrors: 0,
    peakErrorRate: 0,
    peakAvgMs: 0,
    peakP95Ms: 0,
    nonPeakSamples: 0,
    nonPeakErrors: 0,
    nonPeakErrorRate: 0,
    nonPeakAvgMs: 0,
    nonPeakP95Ms: 0,
    errorsAtPeak: 0,
    errorsDuringRampUp: 0,
    errorsDuringRampDown: 0,
  };

  let firstPeakIndex = -1;
  let peakThreshold = 0;

  if (samplesWithThreads.length > 0) {
    let minT = Infinity;
    let maxT = -Infinity;
    let sumT = 0;
    for (const s of samplesWithThreads) {
      if (s.allThreads < minT) minT = s.allThreads;
      if (s.allThreads > maxT) maxT = s.allThreads;
      sumT += s.allThreads;
    }
    const startT = samplesWithThreads[0].allThreads;
    const endT = samplesWithThreads[samplesWithThreads.length - 1].allThreads;
    peakThreshold = Math.max(1, Math.round(maxT * 0.8));

    firstPeakIndex = orderedSamples.findIndex(
      (s) => s.allThreads !== null && s.allThreads >= peakThreshold,
    );

    const peakGroup: NormalizedSample[] = [];
    const nonPeakGroup: NormalizedSample[] = [];
    let errorsAtPeak = 0;
    let errorsDuringRampUp = 0;
    let errorsDuringRampDown = 0;

    orderedSamples.forEach((s, idx) => {
      if (s.allThreads === null) return;
      const isPeak = s.allThreads >= peakThreshold;
      if (isPeak) {
        peakGroup.push(s);
        if (!s.success) errorsAtPeak += 1;
      } else {
        nonPeakGroup.push(s);
        if (!s.success) {
          if (firstPeakIndex !== -1 && idx < firstPeakIndex) {
            errorsDuringRampUp += 1;
          } else {
            errorsDuringRampDown += 1;
          }
        }
      }
    });

    const peakSorted = peakGroup.map((x) => x.elapsedMs).sort((a, b) => a - b);
    const nonPeakSorted = nonPeakGroup.map((x) => x.elapsedMs).sort((a, b) => a - b);
    const rampPattern =
      maxT > minT
        ? `${startT} → ${maxT} → ${endT}`
        : `${maxT} constant`;

    concurrency = {
      available: maxT > 0,
      minThreads: minT,
      maxThreads: maxT,
      avgThreads: round1(sumT / samplesWithThreads.length),
      rampPattern,
      peakThresholdThreads: peakThreshold,
      peakSamples: peakGroup.length,
      peakErrors: errorsAtPeak,
      peakErrorRate: peakGroup.length > 0 ? round1((errorsAtPeak / peakGroup.length) * 100) : 0,
      peakAvgMs:
        peakSorted.length > 0
          ? round1(peakSorted.reduce((a, b) => a + b, 0) / peakSorted.length)
          : 0,
      peakP95Ms: peakSorted.length > 0 ? percentile(peakSorted, 95) : 0,
      nonPeakSamples: nonPeakGroup.length,
      nonPeakErrors: errorsDuringRampUp + errorsDuringRampDown,
      nonPeakErrorRate:
        nonPeakGroup.length > 0
          ? round1(((errorsDuringRampUp + errorsDuringRampDown) / nonPeakGroup.length) * 100)
          : 0,
      nonPeakAvgMs:
        nonPeakSorted.length > 0
          ? round1(nonPeakSorted.reduce((a, b) => a + b, 0) / nonPeakSorted.length)
          : 0,
      nonPeakP95Ms: nonPeakSorted.length > 0 ? percentile(nonPeakSorted, 95) : 0,
      errorsAtPeak,
      errorsDuringRampUp,
      errorsDuringRampDown,
    };
  }

  // Per-endpoint grouping
  const epMap = new Map<string, NormalizedSample[]>();
  const codeCounts = new Map<string, number>();
  const errorMap = new Map<
    string,
    {
      message: string;
      label: string;
      responseCode: string;
      count: number;
      threadSum: number;
      threadCount: number;
      phases: Record<'peak load' | 'ramp-up' | 'ramp-down', number>;
    }
  >();

  orderedSamples.forEach((s, idx) => {
    const arr = epMap.get(s.label);
    if (arr) arr.push(s);
    else epMap.set(s.label, [s]);

    const codeKey = s.responseCode || (s.success ? '200' : 'ERR');
    codeCounts.set(codeKey, (codeCounts.get(codeKey) || 0) + 1);

    if (!s.success) {
      const msg = (s.failureMessage || 'Request failed').slice(0, 140);
      const errKey = `${s.label}::${codeKey}::${msg}`;
      let existing = errorMap.get(errKey);
      if (!existing) {
        existing = {
          message: msg,
          label: s.label,
          responseCode: codeKey,
          count: 0,
          threadSum: 0,
          threadCount: 0,
          phases: { 'peak load': 0, 'ramp-up': 0, 'ramp-down': 0 },
        };
        errorMap.set(errKey, existing);
      }
      existing.count += 1;
      if (concurrency.available && s.allThreads !== null) {
        existing.threadSum += s.allThreads;
        existing.threadCount += 1;
        if (s.allThreads >= peakThreshold) {
          existing.phases['peak load'] += 1;
        } else if (firstPeakIndex !== -1 && idx < firstPeakIndex) {
          existing.phases['ramp-up'] += 1;
        } else {
          existing.phases['ramp-down'] += 1;
        }
      }
    }
  });

  const endpoints: PerfEndpointMetric[] = Array.from(epMap.entries())
    .map(([label, list]) => {
      const sorted = list.map((x) => x.elapsedMs).sort((a, b) => a - b);
      const failedSamples = list.filter((x) => !x.success);
      const errors = failedSamples.length;
      const sum = sorted.reduce((a, b) => a + b, 0);
      const lats = list
        .map((x) => x.latencyMs)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const byteSum = list.reduce((a, x) => a + (Number.isFinite(x.bytes) ? x.bytes : 0), 0);
      const p95Ms = percentile(sorted, 95);
      const maxMs = round1(sorted[sorted.length - 1]);
      const tailSpikeRatio = p95Ms > 0 ? round1(maxMs / p95Ms) : 0;
      const hasTailSpike = tailSpikeRatio >= 3 && maxMs >= 500;

      const epCodeMap = new Map<string, number>();
      for (const fs of failedSamples) {
        const c = fs.responseCode || 'ERR';
        epCodeMap.set(c, (epCodeMap.get(c) || 0) + 1);
      }
      const errorStatusCodes = Array.from(epCodeMap.entries())
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count);

      return {
        label,
        samples: list.length,
        errors,
        errorRate: round1((errors / list.length) * 100),
        avgMs: round1(sum / list.length),
        minMs: round1(sorted[0]),
        p50Ms: percentile(sorted, 50),
        p90Ms: percentile(sorted, 90),
        p95Ms,
        p99Ms: percentile(sorted, 99),
        maxMs,
        tailSpikeRatio,
        hasTailSpike,
        errorStatusCodes,
        avgLatencyMs: lats.length > 0 ? round1(lats.reduce((a, b) => a + b, 0) / lats.length) : null,
        avgBytes: byteSum > 0 ? Math.round(byteSum / list.length) : null,
        throughputRps: durationSec ? round1(list.length / durationSec) : null,
      };
    })
    .sort((a, b) => b.p95Ms - a.p95Ms || b.errorRate - a.errorRate);

  const statusCodes: PerfStatusCodeItem[] = Array.from(codeCounts.entries())
    .map(([code, count]) => ({
      code,
      count,
      sharePct: round1((count / samples.length) * 100),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const topErrors: PerfErrorItem[] = Array.from(errorMap.values())
    .map((item) => {
      const avgThreadsAtError =
        item.threadCount > 0 ? round1(item.threadSum / item.threadCount) : null;
      const phaseParts = (['peak load', 'ramp-up', 'ramp-down'] as const)
        .filter((p) => item.phases[p] > 0)
        .map((p) => (item.phases[p] === item.count ? p : `${item.phases[p]} ${p}`));
      return {
        message: item.message,
        label: item.label,
        responseCode: item.responseCode,
        count: item.count,
        avgThreadsAtError,
        phaseSummary: phaseParts.join(', '),
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Timeline buckets (chronological when timestamps exist, otherwise row-order segments)
  const bucketCount = Math.min(24, Math.max(6, Math.round(orderedSamples.length / 4)));
  const timeline: PerfTimelineBucket[] = [];

  const summarizeBucketThreads = (slice: NormalizedSample[]) => {
    const vals = slice
      .map((x) => x.allThreads)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (vals.length === 0) return { avgThreads: null, maxThreads: null };
    return {
      avgThreads: round1(vals.reduce((a, b) => a + b, 0) / vals.length),
      maxThreads: Math.max(...vals),
    };
  };

  if (validTimestamps.length >= 2 && validTimestamps[validTimestamps.length - 1] > validTimestamps[0]) {
    const startTs = validTimestamps[0];
    const span = validTimestamps[validTimestamps.length - 1] - startTs;
    const step = span / bucketCount;
    const groups: NormalizedSample[][] = Array.from({ length: bucketCount }, () => []);

    for (const s of orderedSamples) {
      if (s.timestampMs === null) continue;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((s.timestampMs - startTs) / step)));
      groups[idx].push(s);
    }

    groups.forEach((g, idx) => {
      const bucketTs = startTs + idx * step;
      const lbl = new Date(bucketTs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      if (g.length === 0) {
        timeline.push({
          label: lbl,
          avgMs: 0,
          p95Ms: 0,
          requests: 0,
          errors: 0,
          errorRate: 0,
          avgThreads: null,
          maxThreads: null,
        });
        return;
      }
      const sorted = g.map((x) => x.elapsedMs).sort((a, b) => a - b);
      const errs = g.filter((x) => !x.success).length;
      const { avgThreads, maxThreads } = summarizeBucketThreads(g);
      timeline.push({
        label: lbl,
        avgMs: round1(sorted.reduce((a, b) => a + b, 0) / sorted.length),
        p95Ms: percentile(sorted, 95),
        requests: g.length,
        errors: errs,
        errorRate: round1((errs / g.length) * 100),
        avgThreads,
        maxThreads,
      });
    });
  } else {
    const chunkSize = Math.max(1, Math.ceil(orderedSamples.length / bucketCount));
    for (let i = 0; i < orderedSamples.length; i += chunkSize) {
      const slice = orderedSamples.slice(i, i + chunkSize);
      const sorted = slice.map((x) => x.elapsedMs).sort((a, b) => a - b);
      const errs = slice.filter((x) => !x.success).length;
      const { avgThreads, maxThreads } = summarizeBucketThreads(slice);
      timeline.push({
        label: `#${Math.floor(i / chunkSize) + 1}`,
        avgMs: round1(sorted.reduce((a, b) => a + b, 0) / sorted.length),
        p95Ms: percentile(sorted, 95),
        requests: slice.length,
        errors: errs,
        errorRate: round1((errs / slice.length) * 100),
        avgThreads,
        maxThreads,
      });
    }
  }

  return {
    fileName,
    fileSizeBytes,
    generatedAt: new Date().toISOString(),
    durationSec,
    totals: {
      samples: samples.length,
      passed,
      failed,
      errorRate: round1((failed / samples.length) * 100),
      throughputRps: overallRps,
      avgMs: round1(sumElapsed / samples.length),
      minMs: round1(allElapsed[0]),
      p50Ms: percentile(allElapsed, 50),
      p90Ms: percentile(allElapsed, 90),
      p95Ms: percentile(allElapsed, 95),
      p99Ms: percentile(allElapsed, 99),
      maxMs: round1(allElapsed[allElapsed.length - 1]),
      avgLatencyMs,
      totalBytes,
      uniqueEndpoints: endpoints.length,
    },
    concurrency,
    endpoints,
    timeline,
    statusCodes,
    topErrors,
    warnings,
  };
}
