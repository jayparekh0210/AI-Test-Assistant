import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  GitBranch,
  Loader2,
  MessageSquare,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { GitHubMark, TestBenchLogo } from './GitHubIcon';
import { isTrustedOAuthOrigin } from '../lib/oauthOrigin';

interface LoginViewProps {
  oauthConfigured: boolean;
  onAuthenticated: () => void;
}

const HERO_IMAGE_PATH = '/src/assets/images/cicd_pipeline_editorial_1798020410387.jpg';

export function LoginView({ oauthConfigured, onAuthenticated }: LoginViewProps) {
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(!oauthConfigured);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrl = `${window.location.origin}/auth/callback`;

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    setShowSetup(!oauthConfigured);
  }, [oauthConfigured]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        onAuthenticated();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(String(event.data?.error || 'GitHub sign-in failed.'));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onAuthenticated]);

  const handleGitHubSignIn = async () => {
    setError(null);
    setConnecting(true);

    try {
      const response = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !data.url) {
        setConnecting(false);
        setError(data.error || 'Could not start GitHub OAuth sign-in.');
        setShowSetup(true);
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setError('Popups are blocked in this browser. Allow popups to sign in with GitHub.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const statusResp = await fetch('/api/auth/status', { credentials: 'include' });
          if (statusResp.ok) {
            const statusData = (await statusResp.json()) as { connected: boolean };
            if (statusData.connected) {
              onAuthenticated();
            }
          }
        } catch {
          // Ignore transient polling check error when popup closes manually
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : 'Unable to reach server.');
    }
  };

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Top Bar — 3-zone contract */}
      <header className="h-16 border-b border-[#E2E8F0] bg-white px-6 lg:px-10 flex items-center justify-between gap-8">
        <a
          href="#top"
          className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
        >
          <TestBenchLogo className="w-7 h-7" />
          <span>TestBench</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
          <a href="#workflow" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
            How it works
          </a>
          <a href="#agents" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
            Agents
          </a>
          <a href="#security" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">
            Access
          </a>
        </nav>

        <button
          type="button"
          onClick={handleGitHubSignIn}
          disabled={connecting}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <GitHubMark className="w-3.5 h-3.5" />
          <span>{connecting ? 'Connecting...' : 'Sign in'}</span>
        </button>
      </header>

      {/* Main Split Hero */}
      <main id="top" className="flex-1 flex flex-col">
        <section className="max-w-7xl w-full mx-auto px-6 lg:px-10 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Left: Auth & Headline */}
          <div className="lg:col-span-5 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#1D4ED8] mb-4">
              TestBench · QA Engineering & CI/CD Suite
            </p>
            <h1 className="text-4xl lg:text-[2.85rem] font-bold tracking-tight leading-[1.1] text-[#0F172A] text-balance mb-5">
              One QA workbench for tests, pipelines, performance, and PR risk.
            </h1>
            <p className="text-base leading-relaxed text-[#475569] max-w-md mb-8">
              Sign in with GitHub so TestBench knows your repositories, branches, and workflows.
              Generate Page Objects, trigger GitHub Actions, analyze JTL/k6 reports, and review
              PR diffs for risky CI changes.
            </p>

            <div className="flex flex-col items-start gap-3 max-w-md w-full">
              <button
                type="button"
                onClick={handleGitHubSignIn}
                disabled={connecting}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E293B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {connecting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <GitHubMark className="w-4 h-4" />
                )}
                <span>
                  {connecting ? 'Waiting for GitHub...' : 'Continue with GitHub'}
                </span>
              </button>

              <p className="text-xs text-[#64748B]">
                GitHub OAuth 2.0 only · Requests repo and workflow dispatch access
              </p>

              {error && (
                <div
                  role="alert"
                  className="w-full mt-2 flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-xs text-[#991B1B]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                  <span>{error}</span>
                </div>
              )}

              {/* OAuth Setup Disclosure */}
              <div className="w-full mt-4 border border-[#E2E8F0] rounded-lg bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSetup((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] transition-colors"
                >
                  <span>
                    {oauthConfigured
                      ? 'OAuth callback configuration'
                      : 'Setup required: Connect a GitHub OAuth app'}
                  </span>
                  {showSetup ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                  )}
                </button>
                {showSetup && (
                  <div className="px-4 pb-4 pt-2 border-t border-[#E2E8F0] space-y-2.5 text-xs text-[#475569]">
                    <p>
                      Register this callback URL in your GitHub OAuth app settings, then add{' '}
                      <code className="font-mono text-[11px] bg-[#F1F5F9] px-1 py-0.5 rounded text-[#0F172A]">
                        GITHUB_CLIENT_ID
                      </code>{' '}
                      and{' '}
                      <code className="font-mono text-[11px] bg-[#F1F5F9] px-1 py-0.5 rounded text-[#0F172A]">
                        GITHUB_CLIENT_SECRET
                      </code>{' '}
                      in Secrets.
                    </p>
                    <div className="flex items-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2">
                      <code className="font-mono text-[11px] text-[#0F172A] truncate flex-1">
                        {callbackUrl}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyCallback}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded transition-colors whitespace-nowrap shrink-0"
                      >
                        {copiedUrl ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Editorial Technical Illustration */}
          <div className="lg:col-span-7 flex">
            <div className="w-full rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] overflow-hidden flex items-center justify-center min-h-[320px] lg:min-h-[460px]">
              {!imgFailed ? (
                <img
                  src={HERO_IMAGE_PATH}
                  alt="Isometric diagram of automated CI/CD pipeline stages routed through cobalt channels"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-10 text-center gap-3">
                  <GitBranch className="w-10 h-10 text-[#1D4ED8]" />
                  <p className="text-sm font-medium text-[#334155]">
                    Automated GitHub Actions Dispatch
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* How it works — single full-width hairline band */}
        <section
          id="workflow"
          className="border-t border-[#E2E8F0] bg-white"
        >
          <div className="max-w-7xl mx-auto px-6 lg:px-10 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-2">
              <MessageSquare className="w-4 h-4 text-[#1D4ED8]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                01. Ask in plain English
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                Tell the CI/CD Agent to run a pipeline. It already knows your signed-in GitHub
                identity and loads your live repositories automatically.
              </p>
            </div>
            <div id="agents" className="space-y-2">
              <GitBranch className="w-4 h-4 text-[#1D4ED8]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                02. Answer guided prompts
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                Select or type the repository, workflow file, branch, and any inputs read
                directly from your workflow YAML.
              </p>
            </div>
            <div id="security" className="space-y-2">
              <Play className="w-4 h-4 text-[#1D4ED8]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                03. Dispatch and track
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                Confirm the summary once to trigger the real GitHub Actions run and monitor
                its live status directly inside the workspace.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 lg:px-10 py-5">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>TestBench · QA Engineering Suite</span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#475569]" />
            <span>OAuth tokens remain server-side in session storage</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
