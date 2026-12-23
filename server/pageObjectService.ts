import { GoogleGenAI } from '@google/genai';
import type {
  PageObjectGenerateResponse,
  PageObjectLocatorItem,
  RepoStyleSample,
} from '../src/types.ts';

const META_DELIMITER = '<<<PAGEOBJECT_META>>>';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 30000,
    },
  });
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BASE64_CHARS = 5_600_000; // ~4 MB decoded

export interface GeneratePageObjectInput {
  className: string;
  language: string;
  tool: string;
  html: string;
  extraInstructions?: string;
  imageBase64?: string;
  imageMimeType?: string;
  repoFullName?: string;
  repoSamples: RepoStyleSample[];
}

function getFileExtension(language: string, tool: string): string {
  const lang = language.toLowerCase();
  if (lang === 'java') return '.java';
  if (lang === 'typescript') return '.ts';
  if (lang === 'javascript') return '.js';
  if (lang === 'python') return tool.toLowerCase().includes('robot') ? '.robot' : '.py';
  if (lang === 'c#' || lang === 'csharp') return '.cs';
  if (lang === 'ruby') return '.rb';
  if (lang === 'kotlin') return '.kt';
  return '.txt';
}

function sanitizeFileName(className: string, language: string, tool: string): string {
  const ext = getFileExtension(language, tool);
  const cleaned = className.replace(/[^a-zA-Z0-9_]/g, '') || 'GeneratedPage';
  if (ext === '.py' || ext === '.rb') {
    const snake = cleaned.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return `${snake}${ext}`;
  }
  return `${cleaned}${ext}`;
}

/**
 * Removes heavy non-DOM noise (<script>, <style>, <svg> inner paths, comments)
 * while preserving tags, IDs, labels, ARIA roles, data-* attributes, and text.
 */
function compactHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<svg\b([^>]*)>[\s\S]*?<\/svg>/gi, '<svg$1></svg>')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 22000);
}

function getPatternGuidance(language: string, tool: string): string {
  const key = `${language.toLowerCase()}::${tool.toLowerCase()}`;
  if (key.includes('java') && key.includes('pagefactory')) {
    return 'Java Selenium PageFactory: @FindBy private WebElement fields, PageFactory.initElements(driver, this) in constructor, WebDriverWait helpers, clean public action methods.';
  }
  if (key.includes('java') && key.includes('selenide')) {
    return 'Java Selenide: SelenideElement fields via $() / byText() / byAttribute() with concise fluent actions.';
  }
  if (key.includes('java') && key.includes('playwright')) {
    return 'Playwright Java: private final Locator fields initialized with getByRole/getByLabel/getByTestId/getByPlaceholder in constructor, plus clean actions.';
  }
  if (key.includes('java') && key.includes('selenium')) {
    return 'Java Selenium By locators: private final By constants, WebDriverWait helpers, clean public methods.';
  }
  if (key.includes('playwright') && (key.includes('typescript') || key.includes('javascript'))) {
    return `Playwright ${language}: class with Locator fields initialized in constructor(page${key.includes('typescript') ? ': Page' : ''}) preferring getByRole/getByLabel/getByPlaceholder/getByTestId, async action methods, and clean export.`;
  }
  if (key.includes('cypress')) {
    return `Cypress ${language}: class with getter methods returning cy.get/cy.contains (prefer data-cy/data-testid/role) and reusable action methods.`;
  }
  if (key.includes('webdriverio')) {
    return `WebdriverIO ${language}: class with element getters $('...') and async action methods.`;
  }
  if (key.includes('python') && key.includes('playwright')) {
    return 'Playwright Python (sync_api): type-hinted Locator attributes in __init__ using get_by_role/get_by_label/get_by_test_id, snake_case methods.';
  }
  if (key.includes('python') && key.includes('robot')) {
    return 'Robot Framework resource file: *** Settings ***, *** Variables ***, and *** Keywords ***.';
  }
  if (key.includes('python') && key.includes('selenium')) {
    return 'Python Selenium: (By.*, selector) class tuples, WebDriverWait helpers, snake_case actions.';
  }
  if ((key.includes('c#') || key.includes('csharp')) && key.includes('pagefactory')) {
    return 'C# Selenium PageFactory: [FindsBy] IWebElement properties, PageFactory.InitElements(driver, this), PascalCase methods.';
  }
  if ((key.includes('c#') || key.includes('csharp')) && key.includes('playwright')) {
    return 'Playwright C#: readonly ILocator fields initialized via GetByRole/GetByLabel/GetByTestId, async Task methods.';
  }
  if ((key.includes('c#') || key.includes('csharp')) && key.includes('selenium')) {
    return 'C# Selenium: private readonly By fields, WebDriverWait helpers, PascalCase methods.';
  }
  if (key.includes('ruby') && key.includes('capybara')) {
    return 'Ruby Capybara: class including Capybara::DSL with readable finder helpers and snake_case actions.';
  }
  if (key.includes('ruby') && key.includes('selenium')) {
    return 'Ruby Selenium: locator constants, Selenium::WebDriver::Wait helpers, snake_case methods.';
  }
  if (key.includes('kotlin') && key.includes('pagefactory')) {
    return 'Kotlin Selenium PageFactory: @FindBy lateinit var fields, init { PageFactory.initElements(driver, this) }, idiomatic functions.';
  }
  if (key.includes('kotlin') && key.includes('playwright')) {
    return 'Kotlin Playwright: private val Locator fields initialized in constructor with getByRole/getByLabel/getByTestId.';
  }
  return `Idiomatic ${language} Page Object class using ${tool} with resilient locators and clean action methods.`;
}

function buildPromptParts(input: GeneratePageObjectInput) {
  const hasImage = Boolean(
    input.imageBase64 &&
      input.imageMimeType &&
      ALLOWED_IMAGE_MIMES.has(input.imageMimeType),
  );

  if (input.imageBase64 && input.imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
    throw new Error('Uploaded image is too large. Please use a PNG, JPEG, or WebP under 4 MB.');
  }

  const samplesBlock =
    input.repoSamples.length > 0
      ? `\n\nRepo style references (${input.repoFullName || 'selected repo'}) — match naming, imports, constructor, locator style, and method patterns:\n${input.repoSamples
          .map((s) => `--- ${s.path} ---\n${s.content.slice(0, 2200)}`)
          .join('\n\n')}`
      : '';

  const cleanedHtml = input.html.trim() ? compactHtml(input.html) : '';

  const userText = [
    `Class: ${input.className} | Language: ${input.language} | Tool: ${input.tool}`,
    input.extraInstructions?.trim() ? `Extra: ${input.extraInstructions.trim()}` : '',
    cleanedHtml
      ? `HTML:\n${cleanedHtml}`
      : 'No HTML provided; derive elements and actions from the attached screenshot.',
    samplesBlock,
  ]
    .filter(Boolean)
    .join('\n\n');

  const inputPayload = hasImage
    ? [
        {
          type: 'image' as const,
          mime_type: input.imageMimeType!,
          data: input.imageBase64!,
        },
        { type: 'text' as const, text: userText },
      ]
    : userText;

  return { hasImage, inputPayload };
}

function parseStreamedOutput(
  fullText: string,
  input: GeneratePageObjectInput,
  hasImage: boolean,
): PageObjectGenerateResponse {
  const delimIdx = fullText.indexOf(META_DELIMITER);
  const rawCode = delimIdx === -1 ? fullText : fullText.slice(0, delimIdx);
  const rawMeta = delimIdx === -1 ? '' : fullText.slice(delimIdx + META_DELIMITER.length).trim();

  const code = rawCode
    .trim()
    .replace(/^```[a-zA-Z0-9_+-]*\n?/, '')
    .replace(/\n?```$/, '')
    .trim();

  let locators: PageObjectLocatorItem[] = [];
  let notes: string[] = [];

  if (rawMeta) {
    const cleanedJson = rawMeta
      .replace(/^```(?:json)?\n?/i, '')
      .replace(/\n?```$/, '')
      .trim();
    try {
      const parsed = JSON.parse(cleanedJson) as {
        locators?: PageObjectLocatorItem[];
        notes?: string[];
      };
      if (Array.isArray(parsed.locators)) locators = parsed.locators;
      if (Array.isArray(parsed.notes)) notes = parsed.notes;
    } catch {
      // Keep generated code even if trailing metadata JSON was incomplete
    }
  }

  return {
    className: input.className,
    fileName: sanitizeFileName(input.className, input.language, input.tool),
    language: input.language,
    tool: input.tool,
    code,
    locators,
    notes,
    usedRepoSamples: input.repoSamples.map((s) => s.path),
    analyzedImage: hasImage,
  };
}

export async function streamPageObject(
  input: GeneratePageObjectInput,
  onCodeDelta: (chunk: string) => void,
): Promise<PageObjectGenerateResponse> {
  const ai = getGeminiClient();
  const { hasImage, inputPayload } = buildPromptParts(input);

  const systemInstruction = `You are PageObject Expert, a senior test automation engineer.
Target: ${input.className} in ${input.language} using ${input.tool}.
Pattern: ${getPatternGuidance(input.language, input.tool)}
Rules:
1. If GitHub repo style references are given, closely match their conventions, imports, constructor, locator helpers, and exports.
2. Prefer resilient locators (role, label, placeholder, data-testid, id, name). If a screenshot is attached, analyze BOTH screenshot and HTML together.
3. Output Format (STRICT — do NOT wrap code in markdown fences):
   - First, output ONLY the raw complete source code for ${input.className}.
   - After the code, output a newline followed by the exact marker ${META_DELIMITER} on its own line.
   - Then output ONE compact JSON object: {"locators":[{"name":"...","strategy":"...","selector":"...","elementType":"..."}],"notes":["...","..."]} with 2-3 concise notes.`;

  const stream = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction: systemInstruction,
    input: inputPayload,
    generation_config: { thinking_level: 'minimal' },
    stream: true,
    store: false,
  });

  let fullText = '';
  let emittedCodeLen = 0;
  let reachedMeta = false;
  const guardLen = META_DELIMITER.length;

  for await (const event of stream) {
    if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
      fullText += event.delta.text;

      if (!reachedMeta) {
        const delimIdx = fullText.indexOf(META_DELIMITER);
        if (delimIdx !== -1) {
          reachedMeta = true;
          if (delimIdx > emittedCodeLen) {
            onCodeDelta(fullText.slice(emittedCodeLen, delimIdx));
            emittedCodeLen = delimIdx;
          }
        } else {
          // Hold back guardLen chars so partial delimiter marker never flashes in code viewer
          const safeEnd = Math.max(0, fullText.length - guardLen);
          if (safeEnd > emittedCodeLen) {
            onCodeDelta(fullText.slice(emittedCodeLen, safeEnd));
            emittedCodeLen = safeEnd;
          }
        }
      }
    }
  }

  if (!reachedMeta && fullText.length > emittedCodeLen) {
    onCodeDelta(fullText.slice(emittedCodeLen));
  }

  if (!fullText.trim()) {
    throw new Error('PageObject Expert returned an empty response. Please try again.');
  }

  return parseStreamedOutput(fullText, input, hasImage);
}

export async function generatePageObject(
  input: GeneratePageObjectInput,
): Promise<PageObjectGenerateResponse> {
  return streamPageObject(input, () => {
    // Non-streaming fallback collects full output silently
  });
}
