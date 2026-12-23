export interface GitHubUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  publicRepos: number;
  totalPrivateRepos?: number;
}

export interface AuthStatusResponse {
  connected: boolean;
  oauthConfigured: boolean;
  user: GitHubUser | null;
}

export interface RepoSummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
  updatedAt: string;
  htmlUrl: string;
}

export interface BranchSummary {
  name: string;
  protected: boolean;
  sha: string;
}

export interface WorkflowInputDef {
  name: string;
  description: string;
  required: boolean;
  default?: string;
  type: 'string' | 'boolean' | 'choice' | 'environment' | 'number';
  options?: string[];
}

export interface WorkflowSummary {
  id: number;
  name: string;
  path: string;
  state: string;
  htmlUrl: string;
  supportsDispatch: boolean;
  inputs: WorkflowInputDef[];
}

export interface WorkflowRunSummary {
  id: number;
  name: string;
  workflowId: number;
  runNumber: number;
  event: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  headSha: string;
  htmlUrl: string;
  actorLogin: string;
  actorAvatarUrl: string;
  createdAt: string;
  updatedAt: string;
  runStartedAt: string | null;
  repoFullName: string;
}

export interface PipelineDraft {
  repoFullName: string | null;
  workflowId: number | null;
  workflowName: string | null;
  workflowPath: string | null;
  branch: string | null;
  inputs: Record<string, string>;
  inputsConfirmed: boolean;
}

export type ElicitationKind = 'none' | 'repo' | 'workflow' | 'branch' | 'inputs' | 'confirm';

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AgentChatResponse {
  reply: string;
  draft: PipelineDraft;
  elicitation: ElicitationKind;
  shouldDispatch: boolean;
  missingFields: string[];
  note?: string;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  elicitation?: ElicitationKind;
  dispatchedRun?: {
    repoFullName: string;
    workflowId: number;
    workflowName: string;
    branch: string;
    inputs: Record<string, string>;
    dispatchedAt: string;
    run?: WorkflowRunSummary | null;
    error?: string;
  };
  draftSnapshot?: PipelineDraft;
  resolved?: boolean;
}

export interface RepoStyleSample {
  path: string;
  content: string;
}

export interface PageObjectLocatorItem {
  name: string;
  strategy: string;
  selector: string;
  elementType: string;
}

export interface PageObjectGenerateResponse {
  className: string;
  fileName: string;
  language: string;
  tool: string;
  code: string;
  locators: PageObjectLocatorItem[];
  notes: string[];
  usedRepoSamples: string[];
  analyzedImage: boolean;
}

export type ReportRange = '1d' | '7d' | '1m';

export interface ReportRunItem extends WorkflowRunSummary {
  durationSec: number | null;
}

export interface RepoReportGroup {
  repoFullName: string;
  totalRuns: number;
  succeeded: number;
  failed: number;
  running: number;
  other: number;
  successRate: number | null;
  avgDurationSec: number | null;
  lastRunAt: string | null;
  runs: ReportRunItem[];
}

export interface WorkflowReliabilityItem {
  repoFullName: string;
  workflowName: string;
  totalRuns: number;
  succeeded: number;
  failed: number;
  successRate: number | null;
  avgDurationSec: number | null;
}

export interface ReportTimelinePoint {
  label: string;
  succeeded: number;
  failed: number;
  other: number;
  total: number;
}

export interface RunsReportTotals {
  totalRuns: number;
  succeeded: number;
  failed: number;
  running: number;
  other: number;
  successRate: number | null;
  avgDurationSec: number | null;
  reposWithRuns: number;
  mostImpactedRepo: string | null;
}

export interface RunsReportResponse {
  range: ReportRange;
  sinceIso: string;
  generatedAt: string;
  selectedRepos: string[];
  totals: RunsReportTotals;
  byRepo: RepoReportGroup[];
  byWorkflow: WorkflowReliabilityItem[];
  timeline: ReportTimelinePoint[];
  errors: Array<{ repoFullName: string; message: string }>;
}

export interface RunsReportAiSummary {
  headline: string;
  findings: string[];
  recommendations: string[];
  generatedAt: string;
}

export type PerfTimeUnit = 'ms' | 's' | 'us';
export type PerfFileKind = 'csv' | 'tsv' | 'xml' | 'json' | 'ndjson' | 'unknown';

export interface PerfFieldMapping {
  label: string;
  elapsed: string;
  timeStamp: string;
  success: string;
  responseCode: string;
  bytes: string;
  latency: string;
  connect: string;
  threadName: string;
  allThreads: string;
  failureMessage: string;
}

export interface PerfSchemaDetection {
  detectedFormat: string;
  fileKind: PerfFileKind;
  confidence: 'High' | 'Medium' | 'Low';
  timeUnit: PerfTimeUnit;
  summary: string;
  delimiter: string;
  isAggregateSummary: boolean;
  mapping: PerfFieldMapping;
  detectedColumns: string[];
}

export interface PerfEndpointMetric {
  label: string;
  samples: number;
  errors: number;
  errorRate: number;
  avgMs: number;
  minMs: number;
  p50Ms: number;
  p90Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  tailSpikeRatio: number;
  hasTailSpike: boolean;
  errorStatusCodes: Array<{ code: string; count: number }>;
  avgLatencyMs: number | null;
  avgBytes: number | null;
  throughputRps: number | null;
}

export interface PerfTimelineBucket {
  label: string;
  avgMs: number;
  p95Ms: number;
  requests: number;
  errors: number;
  errorRate: number;
  avgThreads: number | null;
  maxThreads: number | null;
}

export interface PerfStatusCodeItem {
  code: string;
  count: number;
  sharePct: number;
}

export interface PerfErrorItem {
  message: string;
  label: string;
  responseCode: string;
  count: number;
  avgThreadsAtError: number | null;
  phaseSummary: string;
}

export interface PerfConcurrencySummary {
  available: boolean;
  minThreads: number;
  maxThreads: number;
  avgThreads: number;
  rampPattern: string;
  peakThresholdThreads: number;
  peakSamples: number;
  peakErrors: number;
  peakErrorRate: number;
  peakAvgMs: number;
  peakP95Ms: number;
  nonPeakSamples: number;
  nonPeakErrors: number;
  nonPeakErrorRate: number;
  nonPeakAvgMs: number;
  nonPeakP95Ms: number;
  errorsAtPeak: number;
  errorsDuringRampUp: number;
  errorsDuringRampDown: number;
}

export interface PerfReportData {
  fileName: string;
  fileSizeBytes: number;
  generatedAt: string;
  durationSec: number | null;
  totals: {
    samples: number;
    passed: number;
    failed: number;
    errorRate: number;
    throughputRps: number | null;
    avgMs: number;
    minMs: number;
    p50Ms: number;
    p90Ms: number;
    p95Ms: number;
    p99Ms: number;
    maxMs: number;
    avgLatencyMs: number | null;
    totalBytes: number;
    uniqueEndpoints: number;
  };
  concurrency: PerfConcurrencySummary;
  endpoints: PerfEndpointMetric[];
  timeline: PerfTimelineBucket[];
  statusCodes: PerfStatusCodeItem[];
  topErrors: PerfErrorItem[];
  warnings: string[];
}

export interface PerfImprovementItem {
  priority: 'High' | 'Medium' | 'Low';
  area: string;
  issue: string;
  recommendation: string;
}

export interface PerfAiAnalysis {
  verdict: 'Healthy' | 'Needs Attention' | 'Critical';
  headline: string;
  observations: string[];
  improvements: PerfImprovementItem[];
  nextTests: string[];
  generatedAt: string;
}

export type PerfDeltaStatus = 'improved' | 'degraded' | 'unchanged' | 'added' | 'removed';

export interface PerfEndpointComparison {
  label: string;
  status: PerfDeltaStatus;
  baseline: PerfEndpointMetric | null;
  candidate: PerfEndpointMetric | null;
  deltaP95Ms: number | null;
  deltaP95Pct: number | null;
  deltaP99Ms: number | null;
  deltaP99Pct: number | null;
  deltaAvgMs: number | null;
  deltaAvgPct: number | null;
  deltaErrorRatePts: number | null;
  deltaRps: number | null;
  deltaTailSpikeRatio: number | null;
  hasNewErrors: boolean;
  resolvedErrors: boolean;
}

export interface PerfComparisonTimelinePoint {
  bucket: string;
  baselineP95Ms: number;
  candidateP95Ms: number;
  baselineAvgMs: number;
  candidateAvgMs: number;
  baselineErrorRate: number;
  candidateErrorRate: number;
  baselineVus: number | null;
  candidateVus: number | null;
}

export interface PerfStatusCodeDelta {
  code: string;
  baselineCount: number;
  candidateCount: number;
  delta: number;
}

export interface PerfComparisonData {
  baselineFileName: string;
  candidateFileName: string;
  generatedAt: string;
  overallVerdict: 'Improved' | 'Mixed' | 'Degraded';
  summary: {
    p95DeltaMs: number;
    p95DeltaPct: number | null;
    p99DeltaMs: number;
    p99DeltaPct: number | null;
    avgDeltaMs: number;
    avgDeltaPct: number | null;
    errorRateDeltaPts: number;
    failedDelta: number;
    throughputDeltaRps: number | null;
    throughputDeltaPct: number | null;
    improvedEndpoints: number;
    degradedEndpoints: number;
    unchangedEndpoints: number;
    addedEndpoints: number;
    removedEndpoints: number;
  };
  endpoints: PerfEndpointComparison[];
  timeline: PerfComparisonTimelinePoint[];
  statusCodeDeltas: PerfStatusCodeDelta[];
}

export interface PerfComparisonAiAnalysis {
  verdict: 'Improved' | 'Mixed' | 'Degraded';
  headline: string;
  wins: string[];
  regressions: string[];
  observations: string[];
  recommendations: string[];
  generatedAt: string;
}

export interface PullRequestSummary {
  number: number;
  title: string;
  state: 'open' | 'closed';
  merged: boolean;
  draft: boolean;
  userLogin: string;
  userAvatarUrl: string;
  headRef: string;
  headSha: string;
  baseRef: string;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
}

export interface PullRequestFileItem {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch: string;
  isCiOrConfig: boolean;
  isTestFile: boolean;
  isSensitive: boolean;
}

export interface PullRequestCheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
}

export interface PullRequestDetail {
  pr: PullRequestSummary;
  body: string;
  files: PullRequestFileItem[];
  checks: PullRequestCheckRun[];
  riskFlags: string[];
  truncatedFiles: boolean;
}

export interface PrRiskItem {
  severity: 'High' | 'Medium' | 'Low';
  category: string;
  file: string;
  issue: string;
  recommendation: string;
}

export interface PrCiImpactItem {
  workflowFile: string;
  changeSummary: string;
  risk: 'High' | 'Medium' | 'Low';
}

export interface PullRequestAiReview {
  riskLevel: 'Low' | 'Moderate' | 'High' | 'Critical';
  verdict: 'Approve' | 'Review Carefully' | 'Changes Requested';
  summary: string;
  keyChanges: string[];
  ciRisks: PrCiImpactItem[];
  risks: PrRiskItem[];
  missingTests: string[];
  qaChecklist: string[];
  generatedAt: string;
}





