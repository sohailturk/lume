import { describe, expect, it, vi } from 'vitest';
import { enhanceCodeBlocks, extractLanguage, type CodeHighlighter } from './code-blocks';
import { HighlightCache } from './highlight-cache';

class FakeClassList {
  #values = new Set<string>();
  constructor(private readonly element: FakeElement) {}
  add(name: string): void {
    this.#values.add(name);
    this.element.setAttribute('class', [...this.#values].join(' '));
  }
  contains(name: string): boolean {
    return this.#values.has(name);
  }
}

class FakeElement {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly classList: FakeClassList;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  isConnected = true;
  #text = '';

  constructor(tagName: string, text = '') {
    this.tagName = tagName.toUpperCase();
    this.#text = text;
    this.classList = new FakeClassList(this);
  }

  get textContent(): string {
    return this.children.length > 0
      ? this.children.map((child) => child.textContent).join('')
      : this.#text;
  }

  set textContent(value: string) {
    this.#text = value;
    this.children = [];
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(child: FakeElement): void {
    child.parent = this;
    this.children.push(child);
  }

  querySelector(selector: string): FakeElement | null {
    const tag = selector.toUpperCase();
    for (const child of this.children) {
      if (child.tagName === tag) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  replaceWith(replacement: FakeElement): void {
    const parent = this.parent;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children[index] = replacement;
    replacement.parent = parent;
    this.parent = null;
    this.isConnected = false;
  }
}

function preWithCode(language: string | null, code: string, preLanguage?: string): FakeElement {
  const pre = new FakeElement('pre');
  if (preLanguage) pre.setAttribute('class', `language-${preLanguage}`);
  const codeEl = new FakeElement('code', code);
  if (language) codeEl.setAttribute('class', `language-${language}`);
  pre.append(codeEl);
  return pre;
}

function barePre(language: string | null, code: string): FakeElement {
  const pre = new FakeElement('pre', code);
  if (language) pre.setAttribute('class', `language-${language}`);
  return pre;
}

function fakeDocument(pres: FakeElement[]): Document {
  const body = new FakeElement('body');
  for (const pre of pres) body.append(pre);
  return {
    querySelectorAll: (selector: string) => (selector === 'pre' ? body.children : []),
    importNode: (node: FakeElement) => node,
    defaultView: {
      DOMParser: class {
        parseFromString(html: string) {
          const classMatch = /class="([^"]*)"/.exec(html);
          const pre = new FakeElement('pre', html);
          if (classMatch) pre.setAttribute('class', classMatch[1]);
          return { querySelector: (selector: string) => (selector === 'pre' ? pre : null) };
        }
      },
    },
  } as unknown as Document;
}

function mockHighlighter(): { highlighter: CodeHighlighter; calls: Array<[string, string]> } {
  const calls: Array<[string, string]> = [];
  const highlighter: CodeHighlighter = {
    highlight: vi.fn(async (code: string, lang: string) => {
      calls.push([lang, code]);
      if (lang === 'unknownlang') return null;
      return `<pre class="shiki"><code>${code}</code></pre>`;
    }),
  };
  return { highlighter, calls };
}

describe('extractLanguage', () => {
  it('reads language-xxx from the class attribute', () => {
    expect(extractLanguage({ getAttribute: () => 'language-python' })).toBe('python');
    expect(extractLanguage({ getAttribute: () => 'hljs language-RUST extra' })).toBe('rust');
    expect(extractLanguage({ getAttribute: () => 'no-language-here' })).toBeNull();
    expect(extractLanguage({ getAttribute: () => '' })).toBeNull();
    expect(extractLanguage(null)).toBeNull();
  });
});

describe('enhanceCodeBlocks', () => {
  it('highlights known languages with Shiki HTML and replaces the block', async () => {
    const pre = preWithCode('python', 'print(1)');
    const doc = fakeDocument([pre]);
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    const summary = await enhanceCodeBlocks(doc, highlighter, cache, 1);

    expect(summary).toEqual({ total: 1, highlighted: 1, plain: 0 });
    expect(calls).toEqual([['python', 'print(1)']]);
    expect(pre.isConnected).toBe(false);
    expect(pre.parent).toBeNull();
    const replaced = (doc.querySelectorAll('pre') as unknown as FakeElement[])[0];
    expect(replaced.getAttribute('class')).toBe('shiki');
    expect(replaced.getAttribute('data-lume-language')).toBe('python');
    expect(cache.get(1, 0, 'python', 'print(1)')).toContain('shiki');
  });

  it('falls back to plain monospace when the language is unknown', async () => {
    const pre = preWithCode('unknownlang', 'function mystery(x) {}');
    const doc = fakeDocument([pre]);
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    const summary = await enhanceCodeBlocks(doc, highlighter, cache, 2);

    expect(summary).toEqual({ total: 1, highlighted: 0, plain: 1 });
    expect(calls).toEqual([['unknownlang', 'function mystery(x) {}']]);
    expect(pre.isConnected).toBe(true);
    expect(pre.classList.contains('lume-code-plain')).toBe(true);
    expect(pre.classList.contains('shiki')).toBe(false);
    // Cached as a plain fallback so revisits do not retry Shiki.
    expect(cache.get(2, 0, 'unknownlang', 'function mystery(x) {}')).toBeNull();
  });

  it('handles <pre> without <code> and language tags on <pre>', async () => {
    const pre = barePre('rust', 'fn main() {}');
    const doc = fakeDocument([pre]);
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    const summary = await enhanceCodeBlocks(doc, highlighter, cache, 3);

    expect(summary).toEqual({ total: 1, highlighted: 1, plain: 0 });
    expect(calls).toEqual([['rust', 'fn main() {}']]);
    expect(pre.isConnected).toBe(false);
  });

  it('handles a <pre> with no language tag as plain monospace', async () => {
    const pre = barePre(null, 'plain text');
    const doc = fakeDocument([pre]);
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    const summary = await enhanceCodeBlocks(doc, highlighter, cache, 0);

    expect(summary).toEqual({ total: 1, highlighted: 0, plain: 1 });
    expect(calls).toEqual([]);
    expect(pre.classList.contains('lume-code-plain')).toBe(true);
  });

  it('uses the cache on a revisit and does not call the highlighter again', async () => {
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    const firstPre = preWithCode('python', 'print(1)');
    await enhanceCodeBlocks(fakeDocument([firstPre]), highlighter, cache, 1);
    expect(calls).toHaveLength(1);

    const secondPre = preWithCode('python', 'print(1)');
    const summary = await enhanceCodeBlocks(fakeDocument([secondPre]), highlighter, cache, 1);

    expect(calls).toHaveLength(1);
    expect(summary).toEqual({ total: 1, highlighted: 1, plain: 0 });
    expect(secondPre.isConnected).toBe(false);
  });

  it('caches the plain fallback across revisits too', async () => {
    const { highlighter, calls } = mockHighlighter();
    const cache = new HighlightCache();

    await enhanceCodeBlocks(
      fakeDocument([preWithCode('unknownlang', 'x')]),
      highlighter,
      cache,
      2,
    );
    expect(calls).toHaveLength(1);

    const revisitPre = preWithCode('unknownlang', 'x');
    const summary = await enhanceCodeBlocks(fakeDocument([revisitPre]), highlighter, cache, 2);
    expect(calls).toHaveLength(1);
    expect(summary).toEqual({ total: 1, highlighted: 0, plain: 1 });
    expect(revisitPre.classList.contains('lume-code-plain')).toBe(true);
  });
});
