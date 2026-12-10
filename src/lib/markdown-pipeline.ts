import MarkdownIt from 'markdown-it';
import { fromHighlighter } from '@shikijs/markdown-it';
import DOMPurify from 'dompurify';
import type { TocItem } from '../vendor/foliate-js/view.js';
import { DUAL_THEME, getHighlighter, loadLanguage, normalizeLanguage } from './shiki';

type MarkdownToken = ReturnType<MarkdownIt['parse']>[number];

export interface MarkdownHeading {
  id: string;
  text: string;
  level: 1 | 2 | 3;
}

export interface RenderedMarkdown {
  html: string;
  headings: MarkdownHeading[];
}

export interface MarkdownRenderOptions {
  /** Rewrites an image `src` (e.g. relative local path → asset URL). */
  resolveImageSrc?: (src: string) => string;
  /** Defense-in-depth sanitizer; defaults to DOMPurify in the browser. */
  sanitizeHtml?: (html: string) => string;
}

export const DOMPURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'meta', 'link', 'base'],
};

/**
 * Sanitizes rendered Markdown HTML with DOMPurify. Runs in the browser where
 * DOMPurify has a DOM; unit tests in Node inject their own sanitizer.
 */
export function sanitizeMarkdownHtml(html: string): string {
  if (typeof DOMPurify.sanitize !== 'function') return html;
  return DOMPurify.sanitize(html, DOMPURIFY_CONFIG);
}

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const NON_SLUG_CHARS = /[^\p{L}\p{N}]+/gu;

/** Stable, URL-friendly heading slug (e.g. "Python Example" → "python-example"). */
export function slugifyHeading(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .trim()
    .replace(NON_SLUG_CHARS, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

function inlineText(token: MarkdownToken | undefined): string {
  if (!token) return '';
  if (!token.children || token.children.length === 0) return token.content.trim();
  let text = '';
  for (const child of token.children) {
    if (child.type === 'text' || child.type === 'code_inline' || child.type === 'image') {
      text += child.content;
    } else if (child.type === 'softbreak' || child.type === 'hardbreak') {
      text += ' ';
    } else if (child.children && child.children.length > 0) {
      text += inlineText(child);
    }
  }
  return text.trim();
}

const HEADING_LEVELS: Record<string, 1 | 2 | 3 | null> = {
  h1: 1,
  h2: 2,
  h3: 3,
};

/**
 * Assigns stable slug IDs to H1–H3 heading tokens and collects them in
 * document order. Duplicate headings get a `-2`, `-3`, … suffix.
 */
export function assignHeadingIds(tokens: MarkdownToken[]): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const usedSlugs = new Map<string, number>();

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'heading_open') continue;
    const level = HEADING_LEVELS[token.tag];
    if (!level) continue;

    const text = inlineText(tokens[index + 1]);
    const base = slugifyHeading(text);
    const seen = usedSlugs.get(base) ?? 0;
    usedSlugs.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${seen + 1}`;
    token.attrSet('id', id);
    headings.push({ id, text: text || base, level });
  }

  return headings;
}

/** Converts Markdown headings into the nested TOC shape used by TocDrawer. */
export function headingsToToc(headings: MarkdownHeading[]): TocItem[] {
  const root: TocItem[] = [];
  const stack: { level: number; item: TocItem }[] = [];

  for (const heading of headings) {
    const item: TocItem = { label: heading.text, href: `#${heading.id}` };
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      root.push(item);
    } else {
      const parent = stack[stack.length - 1].item;
      parent.subitems = parent.subitems ?? [];
      parent.subitems.push(item);
    }
    stack.push({ level: heading.level, item });
  }

  return root;
}

/** Reads the language tag from the first token of a fence info string. */
export function fenceLanguage(info: string): string {
  const raw = info.trim().split(/\s+/)[0] ?? '';
  return normalizeLanguage(raw) ?? '';
}

async function preloadFenceLanguages(source: string): Promise<void> {
  const scanner = new MarkdownIt({ html: false });
  const languages = new Set<string>();
  for (const token of scanner.parse(source, {})) {
    if (token.type !== 'fence') continue;
    const language = fenceLanguage(token.info);
    if (language) languages.add(language);
  }
  await Promise.all(
    Array.from(languages, async (language) => {
      // Unknown languages resolve to null and fall back to plain text.
      await loadLanguage(language).catch(() => null);
    }),
  );
}

function renderPlainFence(md: MarkdownIt, tokens: MarkdownToken[], index: number): string {
  const token = tokens[index];
  const language = fenceLanguage(token.info);
  const escaped = md.utils.escapeHtml(token.content);
  const languageClass = language ? ` class="language-${md.utils.escapeHtml(language)}"` : '';
  return `<pre class="lume-code-plain"><code${languageClass}>${escaped}</code></pre>\n`;
}

/**
 * Renders Markdown with markdown-it (html disabled, linkify enabled,
 * typographer disabled), @shikijs/markdown-it for fenced code blocks with the
 * shared dual-theme CSS variables, and DOMPurify defense-in-depth.
 */
export async function renderMarkdown(
  source: string,
  options: MarkdownRenderOptions = {},
): Promise<RenderedMarkdown> {
  await preloadFenceLanguages(source);

  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
  });

  let shikiReady = false;
  try {
    const highlighter = await getHighlighter();
    md.use(
      fromHighlighter(highlighter as Parameters<typeof fromHighlighter>[0], {
        themes: DUAL_THEME,
        defaultColor: false,
        // Shiki accepts the special "text" plain-text fallback at runtime even
        // though its type only lists bundled grammar names.
        fallbackLanguage: 'text' as never,
      }),
    );
    shikiReady = true;
  } catch (error) {
    console.warn('Shiki highlighter failed for Markdown; using plain code blocks', error);
  }

  if (!shikiReady) {
    md.renderer.rules.fence = (tokens, index) => renderPlainFence(md, tokens, index);
  }

  if (options.resolveImageSrc) {
    const resolveImageSrc = options.resolveImageSrc;
    const defaultImageRule = md.renderer.rules.image;
    md.renderer.rules.image = (tokens, index, opts, env, self) => {
      const token = tokens[index];
      const src = token.attrGet('src');
      if (src) {
        token.attrSet('src', resolveImageSrc(src));
      }
      if (defaultImageRule) return defaultImageRule(tokens, index, opts, env, self);
      return self.renderToken(tokens, index, opts);
    };
  }

  const tokens = md.parse(source, {});
  const headings = assignHeadingIds(tokens);
  const rawHtml = md.renderer.render(tokens, md.options, {});
  const sanitize = options.sanitizeHtml ?? sanitizeMarkdownHtml;
  return { html: sanitize(rawHtml), headings };
}
