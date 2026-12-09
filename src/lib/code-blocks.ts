import type { CodeHighlighter } from './shiki';
import type { HighlightCache } from './highlight-cache';

export type { CodeHighlighter } from './shiki';

export interface CodeBlockSummary {
  total: number;
  highlighted: number;
  plain: number;
}

const PLAIN_CLASS = 'lume-code-plain';
const LANGUAGE_CLASS_PATTERN = /(?:^|\s)language-([^\s]+)/;

/** Reads a `language-xxx` tag from the element's class attribute. */
export function extractLanguage(
  element: Pick<Element, 'getAttribute'> | null | undefined,
): string | null {
  if (!element) return null;
  const className = element.getAttribute('class') ?? '';
  const match = LANGUAGE_CLASS_PATTERN.exec(className);
  if (!match) return null;
  const language = match[1].trim().toLowerCase();
  return language.length > 0 ? language : null;
}

function markPlain(pre: Element): void {
  pre.classList.add(PLAIN_CLASS);
}

function parseHighlightedPre(doc: Document, html: string): Element | null {
  const view = doc.defaultView;
  if (!view) return null;
  const parsed = new view.DOMParser().parseFromString(html, 'text/html');
  const pre = parsed.querySelector('pre');
  if (!pre) return null;
  try {
    return doc.importNode(pre, true);
  } catch {
    return null;
  }
}

/**
 * Enhances every `<pre>` in a chapter document:
 * - `<pre><code class="language-xxx">` and `<pre class="language-xxx">` are
 *   highlighted with Shiki (dual-theme CSS variables).
 * - `<pre>` without `<code>` is supported (text content is used as the code).
 * - Blocks without a language, with an unknown language, or when Shiki fails
 *   stay as plain monospace text with the same shared code block styling.
 * - Results are cached per section/block so revisiting a chapter is instant.
 */
export async function enhanceCodeBlocks(
  doc: Document,
  highlighter: CodeHighlighter,
  cache: HighlightCache,
  sectionIndex: number,
): Promise<CodeBlockSummary> {
  const summary: CodeBlockSummary = { total: 0, highlighted: 0, plain: 0 };
  const pres = Array.from(doc.querySelectorAll('pre'));
  summary.total = pres.length;

  for (let blockIndex = 0; blockIndex < pres.length; blockIndex += 1) {
    const pre = pres[blockIndex];
    const codeElement = pre.querySelector('code');
    const language = extractLanguage(codeElement) ?? extractLanguage(pre);
    const sourceElement = codeElement ?? pre;
    const code = sourceElement.textContent ?? '';

    if (!language || code.length === 0) {
      markPlain(pre);
      summary.plain += 1;
      continue;
    }

    let html = cache.get(sectionIndex, blockIndex, language, code);
    if (html === undefined) {
      html = await highlighter.highlight(code, language).catch((error) => {
        console.warn('Code block highlighting failed', error);
        return null;
      });
      cache.set(sectionIndex, blockIndex, language, code, html);
    }

    if (html === null) {
      markPlain(pre);
      summary.plain += 1;
      continue;
    }

    // The section may have been replaced while the highlighter was running.
    if (!pre.isConnected) continue;

    const replacement = parseHighlightedPre(doc, html);
    if (!replacement) {
      markPlain(pre);
      summary.plain += 1;
      continue;
    }
    replacement.setAttribute('data-lume-language', language);
    pre.replaceWith(replacement);
    summary.highlighted += 1;
  }

  return summary;
}
