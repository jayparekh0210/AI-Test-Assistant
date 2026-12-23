/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  FileCode2,
  Gauge,
  GitPullRequest,
  LayoutGrid,
  Loader2,
  LogOut,
  Menu,
  Terminal,
  X,
} from 'lucide-react';
import type { AuthStatusResponse, GitHubUser, RepoSummary } from './types';
import { LoginView } from './components/LoginView';
import { AgentHubView } from './components/AgentHubView';
import { PageObjectExpertView } from './components/PageObjectExpertView';
import { CicdAgentView } from './components/CicdAgentView';
import { PerfTestAnalystView } from './components/PerfTestAnalystView';
import { PrReviewerView } from './components/PrReviewerView';
import { RunsDashboardView } from './components/RunsDashboardView';
import { RecentRunsView } from './components/RecentRunsView';
import { TestBenchLogo } from './components/GitHubIcon';

type AppRoute =
  | 'agents'
  | 'pageobject'
  | 'cicd'
  | 'perf'
  | 'pr-review'
  | 'dashboard'
  | 'runs';

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [user, setUser] = useState<GitHubUser | null>(null);

  const [route, setRoute] = useState<AppRoute>('agents');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  const [preselectedRepo, setPreselectedRepo] = useState<RepoSummary | null>(null);
  const [lastActiveRepoFullName, setLastActiveRepoFullName] = useState<string | null>(null);

  const fetchRepos = useCallback(async (forceRefresh = false) => {
    setReposLoading(true);
    setReposError(null);
    try {
      const resp = await fetch(`/api/github/repos${forceRefresh ? '?refresh=1' : ''}`, {
        credentials: 'include',
      });
      const data = (await resp.json()) as { repos?: RepoSummary[]; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Could not load repositories.');
      setRepos(data.repos || []);
    } catch (err) {
      setReposError(err instanceof Error ? err.message : 'Unable to load repositories.');
    } finally {
      setReposLoading(false);
    }
  }, []);

  const checkAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const resp = await fetch('/api/auth/status', { credentials: 'include' });
      if (resp.ok) {
        const data = (await resp.json()) as AuthStatusResponse;
        setOauthConfigured(Boolean(data.oauthConfigured));
        setUser(data.connected && data.user ? data.user : null);
        if (data.connected && data.user) {
          void fetchRepos();
        }
      }
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, [fetchRepos]);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } finally {
      setUser(null);
      setRepos([]);
      setPreselectedRepo(null);
      setLastActiveRepoFullName(null);
      setRoute('agents');
    }
  };

  const handleOpenCicdAgent = (repo?: RepoSummary) => {
    setPreselectedRepo(repo ?? null);
    if (repo) setLastActiveRepoFullName(repo.fullName);
    setRoute('cicd');
    setMobileMenuOpen(false);
  };

  const handleOpenPageObjectExpert = () => {
    setRoute('pageobject');
    setMobileMenuOpen(false);
  };

  const handleOpenPerfAnalyst = () => {
    setRoute('perf');
    setMobileMenuOpen(false);
  };

  const handleOpenPrReviewer = (repo?: RepoSummary) => {
    if (repo) setLastActiveRepoFullName(repo.fullName);
    setRoute('pr-review');
    setMobileMenuOpen(false);
  };

  const navItems: Array<{ id: AppRoute; label: string; icon: typeof LayoutGrid }> = [
    { id: 'agents', label: 'QA Hub', icon: LayoutGrid },
    { id: 'pageobject', label: 'PageObject Expert', icon: FileCode2 },
    { id: 'cicd', label: 'CI/CD Agent', icon: Terminal },
    { id: 'perf', label: 'PerfTest Analyst', icon: Gauge },
    { id: 'pr-review', label: 'PR Reviewer', icon: GitPullRequest },
    { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
    { id: 'runs', label: 'Recent Runs', icon: Activity },
  ];

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-[#64748B]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
          <span>Loading TestBench...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        oauthConfigured={oauthConfigured}
        onAuthenticated={() => void checkAuthStatus()}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-60 flex-col border-r border-[#E2E8F0] bg-white shrink-0">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-[#E2E8F0]">
          <TestBenchLogo className="w-7 h-7 shrink-0" />
          <div className="leading-none">
            <span className="font-bold tracking-tight text-base text-[#0F172A] whitespace-nowrap block">
              TestBench
            </span>
            <span className="text-[10px] font-medium text-[#64748B] tracking-wide block mt-0.5">
              QA Suite
            </span>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'cicd' && route !== 'cicd') {
                    setPreselectedRepo(null);
                  }
                  setRoute(item.id);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Authenticated GitHub Identity Footer */}
        <div className="p-3 border-t border-[#E2E8F0] space-y-2.5">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.login}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-[#E2E8F0] shrink-0 object-cover"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#E2E8F0] flex items-center justify-center text-xs font-semibold text-[#334155] shrink-0">
                {user.login.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0F172A] truncate">
                {user.name || user.login}
              </p>
              <p className="text-[11px] font-mono text-[#64748B] truncate">
                @{user.login}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Header */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="md:hidden h-14 px-4 border-b border-[#E2E8F0] bg-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2">
            <TestBenchLogo className="w-6 h-6" />
            <span className="font-bold tracking-tight text-sm text-[#0F172A]">
              TestBench
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation"
            className="p-2 rounded-lg text-[#475569] hover:bg-[#F8FAFC]"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-b border-[#E2E8F0] bg-white px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRoute(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium ${
                    active ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#475569]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-[#475569]"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out (@{user.login})</span>
            </button>
          </div>
        )}

        {/* Active View */}
        <main className="flex-1 min-w-0">
          {route === 'agents' && (
            <AgentHubView
              user={user}
              repos={repos}
              reposLoading={reposLoading}
              reposError={reposError}
              onRefreshRepos={() => void fetchRepos(true)}
              onOpenPageObjectExpert={handleOpenPageObjectExpert}
              onOpenCicdAgent={handleOpenCicdAgent}
              onOpenPerfAnalyst={handleOpenPerfAnalyst}
              onOpenPrReviewer={handleOpenPrReviewer}
            />
          )}

          {route === 'pageobject' && (
            <PageObjectExpertView user={user} repos={repos} />
          )}

          {route === 'cicd' && (
            <CicdAgentView
              user={user}
              repos={repos}
              initialRepo={preselectedRepo}
              onRepoSelected={(fullName) => setLastActiveRepoFullName(fullName)}
            />
          )}

          {route === 'perf' && <PerfTestAnalystView />}

          {route === 'pr-review' && (
            <PrReviewerView
              repos={repos}
              defaultRepoFullName={lastActiveRepoFullName}
            />
          )}

          {route === 'dashboard' && (
            <RunsDashboardView
              repos={repos}
              defaultRepoFullName={lastActiveRepoFullName}
            />
          )}

          {route === 'runs' && (
            <RecentRunsView
              repos={repos}
              defaultRepoFullName={lastActiveRepoFullName}
            />
          )}
        </main>
      </div>
    </div>
  );
}
