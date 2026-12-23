export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  const diffMs = Date.now() - date.getTime();
  if (Number.isNaN(diffMs)) return '—';
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDurationSec(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export type RunDisplayTone = 'success' | 'failure' | 'running' | 'neutral';

export function getRunStatusDisplay(
  status: string,
  conclusion: string | null,
): { label: string; tone: RunDisplayTone } {
  if (status === 'queued' || status === 'requested' || status === 'waiting' || status === 'pending') {
    return { label: 'Queued', tone: 'running' };
  }
  if (status === 'in_progress') {
    return { label: 'In progress', tone: 'running' };
  }
  if (status === 'completed') {
    if (conclusion === 'success') return { label: 'Succeeded', tone: 'success' };
    if (conclusion === 'failure') return { label: 'Failed', tone: 'failure' };
    if (conclusion === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
    if (conclusion === 'skipped') return { label: 'Skipped', tone: 'neutral' };
    if (conclusion === 'timed_out') return { label: 'Timed out', tone: 'failure' };
    return { label: conclusion ? conclusion.replace(/_/g, ' ') : 'Completed', tone: 'neutral' };
  }
  return { label: status.replace(/_/g, ' '), tone: 'neutral' };
}

export const DISPATCH_YAML_SNIPPET = `on:
  workflow_dispatch:
    inputs:
      environment:
        description: "Target deployment environment"
        required: true
        type: choice
        default: staging
        options:
          - staging
          - production
      dry_run:
        description: "Run checks without deploying"
        required: false
        type: boolean
        default: false`;
