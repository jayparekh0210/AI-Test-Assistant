import {
  ArrowRight,
  FileCode2,
  Gauge,
  GitBranch,
  GitPullRequest,
  Lock,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import type { GitHubUser, RepoSummary } from '../types';
import { formatRelativeTime } from '../lib/formatters';

interface AgentHubViewProps {
  user: GitHubUser;
  repos: RepoSummary[];
  reposLoading: boolean;
  reposError: string | null;
  onRefreshRepos: () => void;
  onOpenPageObjectExpert: () => void;
  onOpenCicdAgent: (preselectedRepo?: RepoSummary) => void;
  onOpenPerfAnalyst: () => void;
  onOpenPrReviewer: (preselectedRepo?: RepoSummary) => void;
}

export function AgentHubView({
  user,
  repos,
  reposLoading,
  reposError,
  onRefreshRepos,
  onOpenPageObjectExpert,
  onOpenCicdAgent,
  onOpenPerfAnalyst,
  onOpenPrReviewer,
}: AgentHubViewProps) {
  return (
    <div className="max-w-6xl mx-auto px-6 lg:px-10 py-8 space-y-10">
      {/* Greeting Header — clean, no redundant CTA button */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E2E8F0]">
        <div>
          <p className="text-xs font-medium text-[#1D4ED8] mb-1.5">
            QA Engineering Suite · Connected as @{user.login}
          </p>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-[#0F172A]">
            Welcome back, {user.name || user.login}
          </h1>
        </div>
        <p className="text-xs text-[#64748B] tabular-nums">
          4 active QA tools · {repos.length} GitHub repositor{repos.length === 1 ? 'y' : 'ies'}
        </p>
      </div>

      {/* QA Suite Grid — 2x2 balanced layout */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-base font-semibold text-[#0F172A]">QA Workbench</h2>
          <span className="text-xs text-[#64748B] tabular-nums">Pick a workflow to start</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* 1. PageObject Expert (always first) */}
          <button
            type="button"
            onClick={onOpenPageObjectExpert}
            className="group text-left rounded-xl border border-[#CBD5E1] bg-white p-6 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between gap-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#1D4ED8]">
                  <FileCode2 className="w-4 h-4" />
                </div>
                <span className="text-xs font-medium text-[#15803D]">Ready</span>
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] transition-colors">
                  PageObject Expert
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed mt-1">
                  Turn HTML snippets and optional screenshots into Page Object classes across
                  Playwright, Selenium, Cypress, and more—aligned to your repo conventions.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#F1F5F9] text-xs gap-3">
              <span className="text-[#64748B] truncate">
                HTML + Image · Multi-language POM
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] whitespace-nowrap shrink-0">
                <span>Open</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </button>

          {/* 2. CI/CD Agent */}
          <button
            type="button"
            onClick={() => onOpenCicdAgent()}
            className="group text-left rounded-xl border border-[#CBD5E1] bg-white p-6 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between gap-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="w-9 h-9 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center text-[#0F172A] group-hover:bg-[#EFF6FF] group-hover:border-[#BFDBFE] group-hover:text-[#1D4ED8] transition-colors">
                  <Terminal className="w-4 h-4" />
                </div>
                <span className="text-xs font-medium text-[#15803D]">Ready</span>
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] transition-colors">
                  CI/CD Agent
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed mt-1">
                  Trigger GitHub Actions regression and build suites in plain English with
                  guided prompts for repo, workflow, branch, and YAML inputs.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#F1F5F9] text-xs gap-3">
              <span className="text-[#64748B] truncate">
                Dispatch · Live run status
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] whitespace-nowrap shrink-0">
                <span>Launch</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </button>

          {/* 3. PerfTest Analyst */}
          <button
            type="button"
            onClick={onOpenPerfAnalyst}
            className="group text-left rounded-xl border border-[#CBD5E1] bg-white p-6 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between gap-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="w-9 h-9 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center text-[#0F172A] group-hover:bg-[#EFF6FF] group-hover:border-[#BFDBFE] group-hover:text-[#1D4ED8] transition-colors">
                  <Gauge className="w-4 h-4" />
                </div>
                <span className="text-xs font-medium text-[#15803D]">Ready</span>
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] transition-colors">
                  PerfTest Analyst
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed mt-1">
                  Analyze JMeter JTL, k6 JSON, or Locust CSV files with schema detection,
                  P95/P99 tail spikes, concurrency correlation, and before/after run comparison.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#F1F5F9] text-xs gap-3">
              <span className="text-[#64748B] truncate">
                JTL / k6 / Locust · Run compare
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] whitespace-nowrap shrink-0">
                <span>Analyze</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </button>

          {/* 4. Pull Request Reviewer */}
          <button
            type="button"
            onClick={() => onOpenPrReviewer()}
            className="group text-left rounded-xl border border-[#CBD5E1] bg-white p-6 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between gap-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="w-9 h-9 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center text-[#0F172A] group-hover:bg-[#EFF6FF] group-hover:border-[#BFDBFE] group-hover:text-[#1D4ED8] transition-colors">
                  <GitPullRequest className="w-4 h-4" />
                </div>
                <span className="text-xs font-medium text-[#15803D]">Ready</span>
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] transition-colors">
                  Pull Request Reviewer
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed mt-1">
                  Summarize GitHub PR diffs, flag risky CI workflow changes and missing test
                  coverage, and generate an interactive QA verification checklist.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#F1F5F9] text-xs gap-3">
              <span className="text-[#64748B] truncate">
                Diff summary · CI risk flags
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] whitespace-nowrap shrink-0">
                <span>Review</span>
                <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Live GitHub Repositories Quick-Launch Table */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Your GitHub repositories
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Jump directly into a pipeline run or review open pull requests.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshRepos}
            disabled={reposLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reposLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          {reposError ? (
            <div className="p-6 text-sm text-[#B91C1C]">
              {reposError}
            </div>
          ) : reposLoading && repos.length === 0 ? (
            <div className="divide-y divide-[#F1F5F9]">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="h-4 w-56 bg-[#F1F5F9] rounded animate-pulse" />
                  <div className="h-3.5 w-24 bg-[#F1F5F9] rounded animate-pulse" />
                </div>
              ))}
            </div>
          ) : repos.length === 0 ? (
            <div className="p-8 text-center space-y-1">
              <p className="text-sm font-medium text-[#0F172A]">No repositories found</p>
              <p className="text-xs text-[#64748B]">
                Verify your GitHub account has repositories accessible to this OAuth app.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                    <th className="px-5 py-2.5">Repository</th>
                    <th className="px-5 py-2.5">Default branch</th>
                    <th className="px-5 py-2.5">Updated</th>
                    <th className="px-5 py-2.5 text-right">Quick actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-sm">
                  {repos.slice(0, 8).map((repo) => (
                    <tr
                      key={repo.id}
                      className="hover:bg-[#F8FAFC] transition-colors"
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2 min-w-0">
                          {repo.private ? (
                            <Lock className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                          ) : (
                            <GitBranch className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                          )}
                          <span className="font-mono text-[13px] font-medium text-[#0F172A] truncate">
                            {repo.fullName}
                          </span>
                          <span className="text-xs text-[#64748B] shrink-0">
                            · {repo.private ? 'Private' : 'Public'}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-[#475569]">
                        {repo.defaultBranch}
                      </td>
                      <td className="px-5 py-3 text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                        {formatRelativeTime(repo.updatedAt)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenPrReviewer(repo)}
                            className="text-xs font-medium text-[#475569] hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
                          >
                            Review PRs
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenCicdAgent(repo)}
                            className="text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
                          >
                            Run pipeline
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
