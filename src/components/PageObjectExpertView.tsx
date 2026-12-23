import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitBranch,
  ImagePlus,
  Loader2,
  Trash2,
} from 'lucide-react';
import type {
  GitHubUser,
  PageObjectGenerateResponse,
  RepoSummary,
} from '../types';

interface PageObjectExpertViewProps {
  user: GitHubUser;
  repos: RepoSummary[];
}

const LANGUAGE_TOOLS: Record<string, string[]> = {
  Java: ['Selenium (PageFactory)', 'Selenium (By Locators)', 'Playwright', 'Selenide'],
  TypeScript: ['Playwright', 'Cypress', 'WebdriverIO', 'Selenium'],
  JavaScript: ['Playwright', 'Cypress', 'WebdriverIO', 'Selenium'],
  Python: ['Playwright', 'Selenium', 'Robot Framework'],
  'C#': ['Selenium (PageFactory)', 'Selenium (By Locators)', 'Playwright'],
  Ruby: ['Capybara', 'Selenium', 'Playwright'],
  Kotlin: ['Selenium (PageFactory)', 'Playwright', 'Selenide'],
};

const LANGUAGES = Object.keys(LANGUAGE_TOOLS);

const EXAMPLE_HTML = `<form id="login-form" data-testid="login-form">
  <h1>Sign in to your account</h1>
  <label for="email">Email address</label>
  <input id="email" name="email" type="email" placeholder="you@company.com" required />

  <label for="password">Password</label>
  <input id="password" name="password" type="password" required />

  <label>
    <input id="remember" type="checkbox" name="remember" />
    Remember me
  </label>

  <button type="submit" data-testid="login-submit">Sign in</button>
  <a href="/forgot-password">Forgot password?</a>
  <div role="alert" data-testid="login-error"></div>
</form>`;

const AUTOMATION_REPO_KEYWORDS = [
  'playwright',
  'automation',
  'selenium',
  'cypress',
  'pageobject',
  'page-object',
  'pom',
  'webdriver',
  'wdio',
  'e2e',
  'qa',
  'test',
];

function isAutomationRepo(repo: RepoSummary): boolean {
  const haystack = `${repo.fullName} ${repo.description || ''}`.toLowerCase();
  return AUTOMATION_REPO_KEYWORDS.some((kw) => haystack.includes(kw));
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

type OutputTab = 'code' | 'locators' | 'strategy';

export function PageObjectExpertView({ user, repos }: PageObjectExpertViewProps) {
  const sortedRepos = useMemo(() => {
    return [...repos].sort((a, b) => {
      const aMatch = Number(isAutomationRepo(a));
      const bMatch = Number(isAutomationRepo(b));
      if (aMatch !== bMatch) return bMatch - aMatch;
      return a.fullName.localeCompare(b.fullName);
    });
  }, [repos]);

  const defaultAutomationRepo = useMemo(() => {
    return sortedRepos.find((r) => isAutomationRepo(r))?.fullName || '';
  }, [sortedRepos]);

  const [className, setClassName] = useState('LoginPage');
  const [language, setLanguage] = useState<string>('TypeScript');
  const [tool, setTool] = useState<string>('Playwright');
  const [selectedRepo, setSelectedRepo] = useState<string>('');
  const [html, setHtml] = useState<string>('');
  const [extraInstructions, setExtraInstructions] = useState<string>('');

  const [samplePaths, setSamplePaths] = useState<string[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(false);

  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [generating, setGenerating] = useState(false);
  const [streamingCode, setStreamingCode] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PageObjectGenerateResponse | null>(null);
  const [outputTab, setOutputTab] = useState<OutputTab>('code');
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Pre-select the user's Playwright / web automation repo automatically when available
  useEffect(() => {
    if (!selectedRepo && defaultAutomationRepo) {
      setSelectedRepo(defaultAutomationRepo);
    }
  }, [defaultAutomationRepo, selectedRepo]);

  // Keep tool valid when language changes
  const availableTools = LANGUAGE_TOOLS[language] || ['Playwright'];
  useEffect(() => {
    if (!availableTools.includes(tool)) {
      setTool(availableTools[0]);
    }
  }, [language, availableTools, tool]);

  // Inspect selected repo's page-object samples on GitHub
  useEffect(() => {
    if (!selectedRepo || !selectedRepo.includes('/')) {
      setSamplePaths([]);
      return;
    }
    const [owner, repo] = selectedRepo.split('/');
    let cancelled = false;
    setLoadingSamples(true);
    fetch(
      `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/page-samples`,
      { credentials: 'include' },
    )
      .then(async (resp) => {
        if (!resp.ok) return { samplePaths: [] as string[] };
        return (await resp.json()) as { samplePaths: string[] };
      })
      .then((data) => {
        if (!cancelled) setSamplePaths(data.samplePaths || []);
      })
      .catch(() => {
        if (!cancelled) setSamplePaths([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSamples(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRepo]);

  const compressImageIfNeeded = async (
    file: File,
  ): Promise<{ dataUrl: string; base64: string; mimeType: string }> => {
    const readAsDataUrl = () =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Could not read image.'));
        reader.onerror = () => reject(new Error('Could not read image.'));
        reader.readAsDataURL(file);
      });

    const originalDataUrl = await readAsDataUrl();
    const shouldTryCompress = file.size > 350 * 1024;
    if (!shouldTryCompress) {
      const idx = originalDataUrl.indexOf(',');
      return {
        dataUrl: originalDataUrl,
        base64: originalDataUrl.slice(idx + 1),
        mimeType: file.type,
      };
    }

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = originalDataUrl;
      });
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = 'image/webp';
      const compressedUrl = canvas.toDataURL(outMime, 0.82);
      const idx = compressedUrl.indexOf(',');
      const compressedMime = compressedUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
      return {
        dataUrl: compressedUrl,
        base64: compressedUrl.slice(idx + 1),
        mimeType: compressedMime,
      };
    } catch {
      const idx = originalDataUrl.indexOf(',');
      return {
        dataUrl: originalDataUrl,
        base64: originalDataUrl.slice(idx + 1),
        mimeType: file.type,
      };
    }
  };

  const handleImageFile = (file: File | null | undefined) => {
    setImageError(null);
    if (!file) return;
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setImageError('Please upload a PNG, JPEG, or WebP screenshot.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError('Image must be 4 MB or smaller.');
      return;
    }

    void compressImageIfNeeded(file)
      .then(({ dataUrl, base64, mimeType }) => {
        setImagePreviewUrl(dataUrl);
        setImageBase64(base64);
        setImageMimeType(mimeType);
        setImageName(file.name);
      })
      .catch(() => {
        setImageError('Could not read the selected image.');
      });
  };

  const clearImage = () => {
    setImagePreviewUrl(null);
    setImageBase64(null);
    setImageMimeType(null);
    setImageName(null);
    setImageError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!className.trim()) {
      setError('Enter a class name (for example, LoginPage).');
      return;
    }
    if (!html.trim() && !imageBase64) {
      setError('Paste an HTML snippet or attach a screenshot of the page.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setGenerating(true);
    setStreamingCode('');
    setResult(null);
    setOutputTab('code');

    try {
      const resp = await fetch('/api/pageobject/generate-stream', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          className: className.trim(),
          language,
          tool,
          html,
          extraInstructions: extraInstructions.trim() || undefined,
          imageBase64: imageBase64 || undefined,
          imageMimeType: imageMimeType || undefined,
          repoFullName: selectedRepo || undefined,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not generate the Page Object class.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const line = frame.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          try {
            const event = JSON.parse(payloadStr) as {
              type: string;
              text?: string;
              error?: string;
              result?: PageObjectGenerateResponse;
            };
            if (event.type === 'delta' && event.text) {
              setStreamingCode((prev) => prev + event.text);
            } else if (event.type === 'done' && event.result) {
              setResult(event.result);
              setStreamingCode('');
            } else if (event.type === 'error') {
              streamError = event.error || 'Generation failed.';
            }
          } catch {
            // Skip malformed partial frame
          }
        }
      }

      if (streamError) {
        throw new Error(streamError);
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') {
        setError('Generation cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Generation failed.');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setGenerating(false);
    }
  };

  const handleCopyCode = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadCode = () => {
    if (!result) return;
    const blob = new Blob([result.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] md:min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Header */}
      <header className="h-14 border-b border-[#E2E8F0] bg-white px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileCode2 className="w-4 h-4 text-[#1D4ED8] shrink-0" />
          <h1 className="text-sm font-semibold text-[#0F172A] truncate">
            PageObject Expert
          </h1>
          <span className="text-xs text-[#64748B] hidden sm:inline truncate">
            · Form-based POM generator · Connected as @{user.login}
          </span>
        </div>
        {result && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#E2E8F0] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#15803D]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadCode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] border border-[#CBD5E1] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{result.fileName}</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Split Form + Output */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto px-6 lg:px-8 py-6 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Specification Form */}
        <form
          onSubmit={(e) => void handleGenerate(e)}
          className="xl:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:p-6 space-y-5"
        >
          <div className="border-b border-[#F1F5F9] pb-3.5">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Page object specification
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Provide HTML, an optional screenshot, and choose your target framework.
            </p>
          </div>

          {/* Class Name */}
          <div className="space-y-1.5">
            <label htmlFor="po-class-name" className="block text-xs font-medium text-[#334155]">
              Class name
            </label>
            <input
              id="po-class-name"
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="LoginPage"
              required
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>

          {/* Language & Tool Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="po-language" className="block text-xs font-medium text-[#334155]">
                Language
              </label>
              <select
                id="po-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="po-tool" className="block text-xs font-medium text-[#334155]">
                Automation tool & pattern
              </label>
              <select
                id="po-tool"
                value={tool}
                onChange={(e) => setTool(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
              >
                {availableTools.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* GitHub Repository Strategy Selector */}
          <div className="space-y-1.5">
            <label htmlFor="po-repo" className="flex items-center gap-1.5 text-xs font-medium text-[#334155]">
              <GitBranch className="w-3.5 h-3.5 text-[#64748B]" />
              <span>GitHub repo strategy (optional)</span>
            </label>
            <select
              id="po-repo"
              value={selectedRepo}
              onChange={(e) => setSelectedRepo(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
            >
              <option value="">None (use standard best practices)</option>
              {sortedRepos.map((repo) => (
                <option key={repo.id} value={repo.fullName}>
                  {repo.fullName}
                  {isAutomationRepo(repo) ? ' (automation)' : ''}
                </option>
              ))}
            </select>

            {selectedRepo && (
              <p className="text-[11px] text-[#64748B] leading-relaxed">
                {loadingSamples ? (
                  'Inspecting repository page objects...'
                ) : samplePaths.length > 0 ? (
                  <>
                    Matching conventions from{' '}
                    <span className="font-mono text-[#334155]">
                      {samplePaths.join(', ')}
                    </span>
                  </>
                ) : (
                  'No existing Page Object files detected — standard framework patterns will be used.'
                )}
              </p>
            )}
          </div>

          {/* HTML Snippet */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="po-html" className="text-xs font-medium text-[#334155]">
                HTML snippet
              </label>
              <button
                type="button"
                onClick={() => setHtml(EXAMPLE_HTML)}
                className="text-[11px] font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
              >
                Insert sample
              </button>
            </div>
            <textarea
              id="po-html"
              rows={8}
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              placeholder="<form>&#10;  <label for=&quot;email&quot;>Email</label>&#10;  <input id=&quot;email&quot; type=&quot;email&quot; />&#10;  <button type=&quot;submit&quot;>Sign in</button>&#10;</form>"
              className="w-full px-3 py-2.5 text-xs font-mono leading-relaxed rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white thin-scroll"
            />
          </div>

          {/* Optional Screenshot Upload */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Page screenshot (optional)
            </label>
            {imagePreviewUrl ? (
              <div className="flex items-center gap-3 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-2.5">
                <img
                  src={imagePreviewUrl}
                  alt="Uploaded page preview"
                  className="w-16 h-12 rounded border border-[#E2E8F0] object-cover bg-white shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-[#0F172A] truncate">
                    {imageName}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Will be analyzed together with your HTML
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearImage}
                  aria-label="Remove screenshot"
                  className="p-1.5 rounded-md text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleImageFile(e.dataTransfer.files?.[0]);
                }}
                className="w-full rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/40 transition-colors px-4 py-4 flex items-center justify-center gap-2.5 text-xs text-[#475569]"
              >
                <ImagePlus className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                <span>Attach or drop PNG, JPEG, or WebP (max 4 MB)</span>
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => handleImageFile(e.target.files?.[0])}
              className="hidden"
            />
            {imageError && (
              <p className="text-xs text-[#B91C1C]">{imageError}</p>
            )}
          </div>

          {/* Optional Extra Instructions */}
          <div className="space-y-1.5">
            <label htmlFor="po-notes" className="block text-xs font-medium text-[#334155]">
              Additional notes (optional)
            </label>
            <input
              id="po-notes"
              type="text"
              value={extraInstructions}
              onChange={(e) => setExtraInstructions(e.target.value)}
              placeholder="e.g., Prefer data-testid, add fluent waits, include docstrings"
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={generating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating Page Object...</span>
              </>
            ) : (
              <>
                <Code2 className="w-4 h-4" />
                <span>Generate Page Object</span>
              </>
            )}
          </button>
        </form>

        {/* Right Column: Generated Code & Locator Output */}
        <section className="xl:col-span-7 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden flex flex-col min-h-[540px]">
          {!result && !generating ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] flex items-center justify-center text-[#64748B]">
                <Code2 className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-sm">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Ready to generate your Page Object
                </h2>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Fill in the class name, pick a language and automation tool, paste your
                  HTML or attach a screenshot, and click Generate Page Object.
                </p>
              </div>
            </div>
          ) : generating && !streamingCode ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center gap-3">
              <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8]" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#0F172A]">
                  Building {className || 'Page Object'}
                </p>
                <p className="text-xs text-[#64748B]">
                  {imageBase64
                    ? 'Analyzing screenshot, HTML DOM, and framework conventions...'
                    : 'Analyzing HTML DOM and framework conventions...'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="mt-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] underline"
              >
                Cancel
              </button>
            </div>
          ) : generating && streamingCode ? (
            <>
              <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs text-[#0F172A] font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                  <span>Streaming {className || 'Page Object'}...</span>
                </div>
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="text-xs font-medium text-[#475569] hover:text-[#0F172A] underline whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
              <div className="flex-1 bg-[#0F172A] overflow-auto thin-scroll p-5">
                <pre className="font-mono text-[12.5px] leading-relaxed text-[#E2E8F0] whitespace-pre">
                  <code>{streamingCode}</code>
                </pre>
              </div>
            </>
          ) : result ? (
            <>
              {/* Output Header Bar */}
              <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-4 flex-wrap">
                <div className="min-w-0">
                  <p className="font-mono text-xs font-semibold text-[#0F172A] truncate">
                    {result.fileName}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    {result.language} · {result.tool}
                    {result.analyzedImage ? ' · Screenshot analyzed' : ''}
                    {result.usedRepoSamples.length > 0 ? ' · Repo style applied' : ''}
                  </p>
                </div>

                {/* Segmented View Tabs */}
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70 shrink-0">
                  {(
                    [
                      { id: 'code', label: 'Code' },
                      { id: 'locators', label: `Locators (${result.locators.length})` },
                      { id: 'strategy', label: 'Strategy' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setOutputTab(tab.id)}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        outputTab === tab.id
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {outputTab === 'code' && (
                <div className="flex-1 bg-[#0F172A] overflow-auto thin-scroll p-5">
                  <pre className="font-mono text-[12.5px] leading-relaxed text-[#E2E8F0] whitespace-pre">
                    <code>{result.code}</code>
                  </pre>
                </div>
              )}

              {outputTab === 'locators' && (
                <div className="flex-1 overflow-x-auto thin-scroll">
                  {result.locators.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#64748B]">
                      No separate locator summary was returned for this output.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                          <th className="px-5 py-2.5">Element</th>
                          <th className="px-5 py-2.5">Type</th>
                          <th className="px-5 py-2.5">Strategy</th>
                          <th className="px-5 py-2.5">Selector</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] text-xs">
                        {result.locators.map((loc, idx) => (
                          <tr key={`${loc.name}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="px-5 py-3 font-mono font-medium text-[#0F172A] whitespace-nowrap">
                              {loc.name}
                            </td>
                            <td className="px-5 py-3 text-[#475569] whitespace-nowrap">
                              {loc.elementType}
                            </td>
                            <td className="px-5 py-3 text-[#1D4ED8] font-medium whitespace-nowrap">
                              {loc.strategy}
                            </td>
                            <td className="px-5 py-3 font-mono text-[#334155]">
                              {loc.selector}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {outputTab === 'strategy' && (
                <div className="flex-1 p-6 space-y-6 text-sm">
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#0F172A]">
                      Generation notes
                    </h3>
                    <ul className="space-y-2 text-xs text-[#475569] leading-relaxed list-disc pl-5">
                      {result.notes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-4 border-t border-[#F1F5F9] space-y-2">
                    <h3 className="text-xs font-semibold text-[#0F172A]">
                      GitHub repository files referenced
                    </h3>
                    {result.usedRepoSamples.length > 0 ? (
                      <ul className="space-y-1 font-mono text-xs text-[#334155]">
                        {result.usedRepoSamples.map((path) => (
                          <li key={path}>{path}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#64748B]">
                        Standard {result.language} / {result.tool} conventions were used.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
