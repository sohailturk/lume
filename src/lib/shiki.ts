import { createHighlighterCore, type HighlighterCore, type LanguageInput } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';

/** Initial Shiki language set (Locked Decision 10). */
export const BUNDLED_LANGUAGES = [
  'typescript',
  'javascript',
  'json',
  'python',
  'rust',
  'bash',
  'markdown',
  'html',
  'css',
] as const;

/** Dual-theme names; output uses --shiki-light / --shiki-dark CSS variables. */
export const DUAL_THEME = { light: 'github-light', dark: 'github-dark' } as const;

export interface CodeHighlighter {
  highlight(code: string, lang: string): Promise<string | null>;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  typescriptreact: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  javascriptreact: 'javascript',
  py: 'python',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  md: 'markdown',
  htm: 'html',
  yml: 'yaml',
};

// Every Shiki grammar is available lazily as its own chunk. Only the requested
// language is downloaded/loaded; unknown languages fall back to plain monospace.
const LAZY_LANGUAGE_MODULES = import.meta.glob('../../node_modules/shiki/dist/langs/*.mjs', {
  import: 'default',
}) as Record<string, () => Promise<LanguageInput>>;

const lazyLanguageLoaders = new Map<string, () => Promise<LanguageInput>>();
for (const [modulePath, loader] of Object.entries(LAZY_LANGUAGE_MODULES)) {
  const name = modulePath.slice(modulePath.lastIndexOf('/') + 1).replace(/\.mjs$/, '');
  lazyLanguageLoaders.set(name, loader);
}

async function loadInitialLanguages(): Promise<LanguageInput[]> {
  const modules = await Promise.all([
    import('shiki/langs/typescript.mjs'),
    import('shiki/langs/javascript.mjs'),
    import('shiki/langs/json.mjs'),
    import('shiki/langs/python.mjs'),
    import('shiki/langs/rust.mjs'),
    import('shiki/langs/bash.mjs'),
    import('shiki/langs/markdown.mjs'),
    import('shiki/langs/html.mjs'),
    import('shiki/langs/css.mjs'),
  ]);
  return modules.map((module) => (module as { default: LanguageInput }).default);
}

let highlighterPromise: Promise<HighlighterCore> | null = null;

export function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [lightTheme, darkTheme, langs] = await Promise.all([
        import('shiki/themes/github-light.mjs'),
        import('shiki/themes/github-dark.mjs'),
        loadInitialLanguages(),
      ]);
      return createHighlighterCore({
        themes: [
          (lightTheme as { default: never }).default,
          (darkTheme as { default: never }).default,
        ],
        langs,
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
    })().catch((error) => {
      // Allow a later retry if Shiki failed to start.
      highlighterPromise = null;
      throw error;
    });
  }
  return highlighterPromise;
}

export function normalizeLanguage(lang: string): string | null {
  const trimmed = lang.trim().toLowerCase();
  if (!trimmed) return null;
  return LANGUAGE_ALIASES[trimmed] ?? trimmed;
}

async function ensureLanguage(
  highlighter: HighlighterCore,
  normalized: string,
): Promise<string | null> {
  const loaded = highlighter.getLoadedLanguages();
  if (loaded.includes(normalized)) return normalized;

  const loader = lazyLanguageLoaders.get(normalized);
  if (!loader) return null;
  try {
    const language = await loader();
    await highlighter.loadLanguage(language);
    return highlighter.getLoadedLanguages().includes(normalized) ? normalized : null;
  } catch (error) {
    console.warn(`Shiki could not load language "${normalized}"`, error);
    return null;
  }
}

/**
 * Loads a language grammar into the shared highlighter, lazily for languages
 * outside the bundled set. Resolves to the loaded language name, or null when
 * the language is unknown or could not be loaded.
 */
export async function loadLanguage(lang: string): Promise<string | null> {
  const normalized = normalizeLanguage(lang);
  if (!normalized) return null;
  try {
    const highlighter = await getHighlighter();
    return await ensureLanguage(highlighter, normalized);
  } catch (error) {
    console.warn(`Shiki could not load language "${lang}"`, error);
    return null;
  }
}

/**
 * Highlights code with Shiki using the dual-theme CSS-variables approach.
 * Returns HTML (`<pre class="shiki">...</pre>`) or `null` when the language is
 * unknown or Shiki fails, so the caller can fall back to plain monospace.
 */
export async function highlightCode(code: string, lang: string): Promise<string | null> {
  const normalized = normalizeLanguage(lang);
  if (!normalized) return null;
  try {
    const highlighter = await getHighlighter();
    const name = await ensureLanguage(highlighter, normalized);
    if (!name) return null;
    return highlighter.codeToHtml(code, {
      lang: name,
      themes: DUAL_THEME,
      defaultColor: false,
    });
  } catch (error) {
    console.warn(`Shiki highlighting failed for language "${lang}"`, error);
    return null;
  }
}

export const shikiHighlighter: CodeHighlighter = { highlight: highlightCode };
