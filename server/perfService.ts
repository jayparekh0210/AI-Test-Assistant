import { GoogleGenAI } from '@google/genai';
import type {
  PerfAiAnalysis,
  PerfComparisonAiAnalysis,
  PerfComparisonData,
  PerfReportData,
  PerfSchemaDetection,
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
      timeout: 18000,
    },
  });
}

export async function detectPerfFileSchema(
  fileName: string,
  sampleText: string,
): Promise<PerfSchemaDetection> {
  const ai = getGeminiClient();

  const prompt = `Inspect this performance testing results file sample and identify its exact format and field mapping.

File name: ${fileName}
Sample content:
${sampleText.slice(0, 6500)}

Identify:
- detectedFormat (e.g. "JMeter JTL (CSV)", "JMeter JTL (XML)", "k6 JSON (NDJSON)", "k6 Summary JSON", "Locust Stats CSV", "Gatling / Custom CSV")
- fileKind ("csv" | "tsv" | "xml" | "json" | "ndjson" | "unknown")
- confidence ("High" | "Medium" | "Low")
- timeUnit ("ms" | "s" | "us") — JMeter JTL & k6 duration are typically "ms"
- delimiter ("," | "\\t" | ";" | "")
- isAggregateSummary (true only if each row already summarizes multiple requests, e.g. Locust stats.csv)
- mapping: exact header/attribute/JSON-key names present in the sample for label, elapsed, timeStamp, success, responseCode, bytes, latency, connect, threadName, allThreads, failureMessage (use "" when absent). Note: allThreads refers to active concurrency/virtual user count (e.g. "allThreads", "grpThreads", "na", "vus", "threads", "concurrency").
- detectedColumns: array of column/attribute/key names seen
- summary: 1 concise sentence explaining what schema was detected.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction:
      'You are a performance engineering schema analyzer. Return accurate field mappings matching the exact column, XML attribute, or JSON key names in the sample.',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          detectedFormat: { type: 'string' },
          fileKind: {
            type: 'string',
            enum: ['csv', 'tsv', 'xml', 'json', 'ndjson', 'unknown'],
          },
          confidence: {
            type: 'string',
            enum: ['High', 'Medium', 'Low'],
          },
          timeUnit: {
            type: 'string',
            enum: ['ms', 's', 'us'],
          },
          delimiter: { type: 'string' },
          isAggregateSummary: { type: 'boolean' },
          summary: { type: 'string' },
          detectedColumns: {
            type: 'array',
            items: { type: 'string' },
          },
          mapping: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              elapsed: { type: 'string' },
              timeStamp: { type: 'string' },
              success: { type: 'string' },
              responseCode: { type: 'string' },
              bytes: { type: 'string' },
              latency: { type: 'string' },
              connect: { type: 'string' },
              threadName: { type: 'string' },
              allThreads: { type: 'string' },
              failureMessage: { type: 'string' },
            },
            required: [
              'label',
              'elapsed',
              'timeStamp',
              'success',
              'responseCode',
              'bytes',
              'latency',
              'connect',
              'threadName',
              'allThreads',
              'failureMessage',
            ],
          },
        },
        required: [
          'detectedFormat',
          'fileKind',
          'confidence',
          'timeUnit',
          'delimiter',
          'isAggregateSummary',
          'summary',
          'detectedColumns',
          'mapping',
        ],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Could not detect the file schema. Please check the file format.');
  }

  return JSON.parse(rawText) as PerfSchemaDetection;
}

export async function generatePerfAiAnalysis(
  report: PerfReportData,
  schema: PerfSchemaDetection,
  targetSlaMs?: number,
  isDefaultSla?: boolean,
): Promise<PerfAiAnalysis> {
  const ai = getGeminiClient();

  const effectiveSla = targetSlaMs && targetSlaMs > 0 ? targetSlaMs : 1000;
  const usingDefault = isDefaultSla || !targetSlaMs;

  const endpointLines = report.endpoints
    .slice(0, 14)
    .map((e) => {
      const errCodes =
        e.errorStatusCodes && e.errorStatusCodes.length > 0
          ? ` errCodes=[${e.errorStatusCodes.map((c) => `${c.code}x${c.count}`).join(', ')}]`
          : '';
      const spikeFlag = e.hasTailSpike ? ` [TAIL SPIKE ${e.tailSpikeRatio}x max/p95]` : ` max/p95=${e.tailSpikeRatio}x`;
      return `${e.label}: n=${e.samples}, err=${e.errorRate}%${errCodes}, avg=${e.avgMs}ms, p50=${e.p50Ms}ms, p90=${e.p90Ms}ms, p95=${e.p95Ms}ms, p99=${e.p99Ms}ms, max=${e.maxMs}ms,${spikeFlag}, rps=${e.throughputRps ?? 'n/a'}`;
    })
    .join('\n');

  const healthyTailSpikes = report.endpoints
    .filter((e) => e.errorRate === 0 && e.hasTailSpike)
    .map(
      (e) =>
        `${e.label}: 0% errors, P95=${e.p95Ms}ms, P99=${e.p99Ms}ms, max=${e.maxMs}ms (${e.tailSpikeRatio}x max/P95 ratio)`,
    )
    .join('\n');

  const errorLines = report.topErrors
    .slice(0, 10)
    .map((err) => {
      const phaseParts: string[] = [];
      if (err.responseCode) phaseParts.push(`HTTP ${err.responseCode}`);
      if (err.phaseSummary) phaseParts.push(err.phaseSummary);
      if (err.avgThreadsAtError !== null) phaseParts.push(`~${err.avgThreadsAtError} VUs`);
      const context = phaseParts.length > 0 ? ` [${phaseParts.join(' | ')}]` : '';
      return `${err.label} (x${err.count})${context}: ${err.message}`;
    })
    .join('\n');

  const codeLines = report.statusCodes
    .slice(0, 10)
    .map((c) => `${c.code}: ${c.count} (${c.sharePct}%)`)
    .join(', ');

  const concurrencySection = report.concurrency?.available
    ? `Concurrency / Thread Profile:
rampPattern=${report.concurrency.rampPattern} VUs (min=${report.concurrency.minThreads}, avg=${report.concurrency.avgThreads}, max=${report.concurrency.maxThreads})
peakWindow (>=${report.concurrency.peakThresholdThreads} VUs): samples=${report.concurrency.peakSamples}, errors=${report.concurrency.peakErrors} (${report.concurrency.peakErrorRate}%), avg=${report.concurrency.peakAvgMs}ms, p95=${report.concurrency.peakP95Ms}ms
nonPeakWindow (<${report.concurrency.peakThresholdThreads} VUs): samples=${report.concurrency.nonPeakSamples}, errors=${report.concurrency.nonPeakErrors} (${report.concurrency.nonPeakErrorRate}%), avg=${report.concurrency.nonPeakAvgMs}ms, p95=${report.concurrency.nonPeakP95Ms}ms
errorDistribution: ramp-up=${report.concurrency.errorsDuringRampUp}, peak=${report.concurrency.errorsAtPeak}, ramp-down=${report.concurrency.errorsDuringRampDown}`
    : 'Concurrency / Thread Profile: not present in file';

  const prompt = `Analyze this performance test report and provide concrete improvement recommendations. Use ONLY the exact numbers provided below.

File: ${report.fileName} | Format: ${schema.detectedFormat}
${usingDefault ? `Target P95 SLA: ${effectiveSla} ms (default ${effectiveSla}ms SLA — not custom-configured by the user; always label it "(default ${effectiveSla}ms SLA)" whenever mentioning it)` : `Target P95 SLA: ${effectiveSla} ms (user-configured)`}

Overall Metrics:
samples=${report.totals.samples}, passed=${report.totals.passed}, failed=${report.totals.failed}, errorRate=${report.totals.errorRate}%, durationSec=${report.durationSec ?? 'n/a'}, throughputRps=${report.totals.throughputRps ?? 'n/a'}, avg=${report.totals.avgMs}ms, p50=${report.totals.p50Ms}ms, p90=${report.totals.p90Ms}ms, p95=${report.totals.p95Ms}ms, p99=${report.totals.p99Ms}ms, max=${report.totals.maxMs}ms, avgLatency=${report.totals.avgLatencyMs ?? 'n/a'}ms

${concurrencySection}

Status Codes: ${codeLines || 'n/a'}

Endpoints (sorted by P95):
${endpointLines}

Healthy Endpoints With Tail Spikes (0% errors but high max / P95 ratio):
${healthyTailSpikes || 'None'}

Top Errors (with exact HTTP response code and load phase):
${errorLines || 'None'}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction:
      'You are a principal performance engineer. Be direct, factual, and strictly grounded in the exact metrics provided. Rules:\n' +
      '1. Error root cause: Always cite the exact HTTP response code alongside any assertion failure. If a request returned HTTP 5xx (e.g., HTTP 500) AND failed a text assertion like /success/, clearly attribute it to a server-side error/crash (5xx) rather than a malformed 200 OK response or "response consistency" issue.\n' +
      '2. Tail spikes: Explicitly flag endpoints with high max/P95 ratios or high P99 even when error rate is 0% (mention P99 and max values, and suggest checking GC pauses, cold caches, lock contention, or DB pool waits).\n' +
      '3. Concurrency correlation: When thread/VU metrics are provided, explicitly state the ramp pattern and whether latency increases and errors clustered at peak concurrency vs. ramp-up/ramp-down.\n' +
      '4. SLA transparency: If the SLA is marked as default, always write "(default 1000ms SLA)" (or the exact default value) so readers know it was not user-configured.\n' +
      '5. Writing quality: Double-check grammar and articles (e.g., "an endurance soak test", not "a endurance soak test"). Return a verdict (Healthy, Needs Attention, or Critical), 1 concise headline, 3-5 exact observations, 3-5 prioritized improvements explaining what to fix and how, and 2-3 follow-up load tests.',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          verdict: {
            type: 'string',
            enum: ['Healthy', 'Needs Attention', 'Critical'],
          },
          headline: { type: 'string' },
          observations: {
            type: 'array',
            items: { type: 'string' },
          },
          improvements: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                priority: {
                  type: 'string',
                  enum: ['High', 'Medium', 'Low'],
                },
                area: { type: 'string' },
                issue: { type: 'string' },
                recommendation: { type: 'string' },
              },
              required: ['priority', 'area', 'issue', 'recommendation'],
            },
          },
          nextTests: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['verdict', 'headline', 'observations', 'improvements', 'nextTests'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Could not generate performance analysis summary.');
  }

  const parsed = JSON.parse(rawText) as Omit<PerfAiAnalysis, 'generatedAt'>;
  return {
    verdict: parsed.verdict,
    headline: parsed.headline,
    observations: Array.isArray(parsed.observations) ? parsed.observations.slice(0, 5) : [],
    improvements: Array.isArray(parsed.improvements) ? parsed.improvements.slice(0, 6) : [],
    nextTests: Array.isArray(parsed.nextTests) ? parsed.nextTests.slice(0, 4) : [],
    generatedAt: new Date().toISOString(),
  };
}

export async function generatePerfComparisonAiAnalysis(
  baseline: PerfReportData,
  candidate: PerfReportData,
  comparison: PerfComparisonData,
  targetSlaMs?: number,
  isDefaultSla?: boolean,
): Promise<PerfComparisonAiAnalysis> {
  const ai = getGeminiClient();

  const effectiveSla = targetSlaMs && targetSlaMs > 0 ? targetSlaMs : 1000;
  const usingDefault = isDefaultSla || !targetSlaMs;

  const epLines = comparison.endpoints
    .slice(0, 16)
    .map((e) => {
      if (e.status === 'added' && e.candidate) {
        return `${e.label} [NEW]: p95=${e.candidate.p95Ms}ms, err=${e.candidate.errorRate}%, samples=${e.candidate.samples}`;
      }
      if (e.status === 'removed' && e.baseline) {
        return `${e.label} [REMOVED]: baseline p95=${e.baseline.p95Ms}ms, err=${e.baseline.errorRate}%`;
      }
      const b = e.baseline!;
      const c = e.candidate!;
      const bCodes = b.errorStatusCodes?.map((x) => `${x.code}x${x.count}`).join('/') || 'none';
      const cCodes = c.errorStatusCodes?.map((x) => `${x.code}x${x.count}`).join('/') || 'none';
      return `${e.label} [${e.status.toUpperCase()}]: P95 ${b.p95Ms}→${c.p95Ms}ms (${e.deltaP95Ms !== null && e.deltaP95Ms > 0 ? '+' : ''}${e.deltaP95Ms}ms / ${e.deltaP95Pct !== null ? `${e.deltaP95Pct > 0 ? '+' : ''}${e.deltaP95Pct}%` : 'n/a'}), P99 ${b.p99Ms}→${c.p99Ms}ms, Max ${b.maxMs}→${c.maxMs}ms (spike ${b.tailSpikeRatio}x→${c.tailSpikeRatio}x), err ${b.errorRate}%→${c.errorRate}% (codes ${bCodes}→${cCodes})`;
    })
    .join('\n');

  const codeLines = comparison.statusCodeDeltas
    .slice(0, 10)
    .map((sc) => `HTTP ${sc.code}: ${sc.baselineCount}→${sc.candidateCount} (${sc.delta >= 0 ? '+' : ''}${sc.delta})`)
    .join(', ');

  const concLine =
    baseline.concurrency?.available || candidate.concurrency?.available
      ? `Concurrency: baseline=${baseline.concurrency?.available ? `${baseline.concurrency.rampPattern} VUs (peak P95 ${baseline.concurrency.peakP95Ms}ms, peak err ${baseline.concurrency.peakErrorRate}%)` : 'n/a'} | candidate=${candidate.concurrency?.available ? `${candidate.concurrency.rampPattern} VUs (peak P95 ${candidate.concurrency.peakP95Ms}ms, peak err ${candidate.concurrency.peakErrorRate}%)` : 'n/a'}`
      : 'Concurrency: not present in either file';

  const s = comparison.summary;
  const prompt = `Compare these two performance test runs (Baseline vs. Candidate) and explain exact improvements, regressions, and recommended actions. Use ONLY the exact numbers provided.

Baseline: ${baseline.fileName} (${baseline.totals.samples} samples, duration=${baseline.durationSec ?? 'n/a'}s)
Candidate: ${candidate.fileName} (${candidate.totals.samples} samples, duration=${candidate.durationSec ?? 'n/a'}s)
${usingDefault ? `Target P95 SLA: ${effectiveSla} ms (default ${effectiveSla}ms SLA — always label it "(default ${effectiveSla}ms SLA)" whenever mentioning it)` : `Target P95 SLA: ${effectiveSla} ms (user-configured)`}

Overall Comparison:
P95: ${baseline.totals.p95Ms}→${candidate.totals.p95Ms}ms (${s.p95DeltaMs >= 0 ? '+' : ''}${s.p95DeltaMs}ms, ${s.p95DeltaPct !== null ? `${s.p95DeltaPct >= 0 ? '+' : ''}${s.p95DeltaPct}%` : 'n/a'})
P99: ${baseline.totals.p99Ms}→${candidate.totals.p99Ms}ms (${s.p99DeltaMs >= 0 ? '+' : ''}${s.p99DeltaMs}ms, ${s.p99DeltaPct !== null ? `${s.p99DeltaPct >= 0 ? '+' : ''}${s.p99DeltaPct}%` : 'n/a'})
Avg: ${baseline.totals.avgMs}→${candidate.totals.avgMs}ms (${s.avgDeltaMs >= 0 ? '+' : ''}${s.avgDeltaMs}ms, ${s.avgDeltaPct !== null ? `${s.avgDeltaPct >= 0 ? '+' : ''}${s.avgDeltaPct}%` : 'n/a'})
Error rate: ${baseline.totals.errorRate}%→${candidate.totals.errorRate}% (${s.errorRateDeltaPts >= 0 ? '+' : ''}${s.errorRateDeltaPts} pts, failed delta ${s.failedDelta >= 0 ? '+' : ''}${s.failedDelta})
Throughput: ${baseline.totals.throughputRps ?? 'n/a'}→${candidate.totals.throughputRps ?? 'n/a'} req/s (${s.throughputDeltaRps !== null ? `${s.throughputDeltaRps >= 0 ? '+' : ''}${s.throughputDeltaRps} req/s` : 'n/a'})
Endpoint counts: ${s.improvedEndpoints} improved, ${s.degradedEndpoints} degraded, ${s.unchangedEndpoints} unchanged, ${s.addedEndpoints} added, ${s.removedEndpoints} removed

${concLine}
Status Code Deltas: ${codeLines || 'n/a'}

Per-Endpoint Deltas:
${epLines}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction:
      'You are a principal performance engineer comparing a baseline load test against a new candidate run. Rules:\n' +
      '1. Clearly separate concrete improvements (wins) from regressions (degradations), citing exact endpoint names, before→after values, and percent/point deltas.\n' +
      '2. Cite exact HTTP status code shifts (e.g., HTTP 500 dropping from 2 to 0, or new HTTP 500/503 responses) rather than vague error phrasing.\n' +
      '3. Note tail-spike changes (max/P95 ratio and P99 shifts) even on 0%-error endpoints.\n' +
      '4. Note if the two runs had different concurrency/VU ramp profiles or sample counts so comparisons are fair.\n' +
      '5. If the SLA is marked as default, always write "(default 1000ms SLA)" (or the exact default value). Use crisp, error-free grammar (e.g., "an endurance soak test").',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          verdict: {
            type: 'string',
            enum: ['Improved', 'Mixed', 'Degraded'],
          },
          headline: { type: 'string' },
          wins: { type: 'array', items: { type: 'string' } },
          regressions: { type: 'array', items: { type: 'string' } },
          observations: { type: 'array', items: { type: 'string' } },
          recommendations: { type: 'array', items: { type: 'string' } },
        },
        required: ['verdict', 'headline', 'wins', 'regressions', 'observations', 'recommendations'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Could not generate performance comparison summary.');
  }

  const parsed = JSON.parse(rawText) as Omit<PerfComparisonAiAnalysis, 'generatedAt'>;
  return {
    verdict: parsed.verdict,
    headline: parsed.headline,
    wins: Array.isArray(parsed.wins) ? parsed.wins.slice(0, 6) : [],
    regressions: Array.isArray(parsed.regressions) ? parsed.regressions.slice(0, 6) : [],
    observations: Array.isArray(parsed.observations) ? parsed.observations.slice(0, 5) : [],
    recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 5) : [],
    generatedAt: new Date().toISOString(),
  };
}

