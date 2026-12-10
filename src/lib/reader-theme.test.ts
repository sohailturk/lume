import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptReaderCssForShadow,
  buildFontFaceCss,
  buildReaderCss,
  buildShadowReaderCss,
  CODE_FONT_FAMILY,
  FONT_FACE_SOURCES,
  fontFamilyCssValue,
  MARKDOWN_ROOT_ATTR,
  MARKDOWN_STYLE_ID,
  READER_STYLE_ID,
  READER_THEMES,
} from '../styles/reader-theme';
import { HighlightCache } from './highlight-cache';
import { enhanceCodeBlocks, type CodeHighlighter } from './code-blocks';

const root = path.resolve(import.meta.dirname, '..', '..');
const cssPath = path.join(root, 'src', 'styles', 'reader-theme.css');
const css = readFileSync(cssPath, 'utf8');

describe('reader theme tokens', () => {
  it('defines tokens for light, sepia, dark and oled themes', () => {
    expect(READER_THEMES).toEqual(['light', 'sepia', 'dark', 'oled']);
    for (const theme of READER_THEMES) {
      const selector = theme === 'light' ? ":root,\n[data-theme='light']" : `[data-theme='${theme}']`;
      expect(css, theme).toContain(selector);
    }
    for (const token of [
      '--app-bg',
      '--app-panel',
      '--app-fg',
      '--app-accent',
      '--reader-bg',
      '--reader-fg',
      '--reader-code-bg',
      '--reader-code-border',
    ]) {
      const occurrences = css.split(token).length - 1;
      // Defined in all four theme blocks (plus var() usages).
      expect(occurrences, token).toBeGreaterThanOrEqual(4);
    }
  });

  it('drives Shiki colors only through CSS variables (light/sepia vs dark/oled)', () => {
    expect(css).toContain("html[data-lume-reader='true'] .shiki span");
    expect(css).toContain('color: var(--shiki-light, inherit)');
    expect(css).toContain("[data-theme='dark'] .shiki span");
    expect(css).toContain("[data-theme='oled'] .shiki span");
    expect(css).toContain('color: var(--shiki-dark, inherit)');
    // No hard-coded Shiki hex colors in the theme stylesheet.
    expect(css.toLowerCase()).not.toContain('#24292e');
    expect(css.toLowerCase()).not.toContain('#e1e4e8');
    expect(css.toLowerCase()).not.toContain('github-light');
  });

  it('styles code blocks for developer readability without wrapping', () => {
    expect(css).toContain("html[data-lume-reader='true'] pre {");
    expect(css).toContain('overflow-x: auto !important');
    expect(css).toContain('white-space: pre !important');
    expect(css).toContain('overflow-wrap: normal !important');
    expect(css).toContain('word-break: normal !important');
    expect(css).toContain('padding: 0.85em 1em !important');
    expect(css).toContain("font-family: 'JetBrains Mono'");
    expect(css).toContain('background-color: var(--reader-code-bg) !important');
    // Plain fallback uses the exact same pre rules as highlighted blocks.
    expect(css).not.toMatch(/pre\.lume-code-plain\s*\{/);
  });

  it('scopes reader content rules to the reader attribute so the app chrome is untouched', () => {
    expect(css).toContain("html[data-lume-reader='true'] body");
    expect(css).not.toMatch(/(^|\n)body\s*\{/);
    expect(css).not.toMatch(/(^|\n)pre\s*\{/);
    expect(READER_STYLE_ID).toBe('lume-reader-style');
  });

  it('adapts the reader stylesheet for the Markdown Shadow DOM root', () => {
    expect(MARKDOWN_ROOT_ATTR).toBe('data-lume-markdown-root');
    expect(MARKDOWN_STYLE_ID).toBe('lume-markdown-style');
    const adapted = adaptReaderCssForShadow(css);
    expect(adapted).not.toContain("html[data-lume-reader='true']");
    expect(adapted).toContain(`[${MARKDOWN_ROOT_ATTR}='true'] body`);
    expect(adapted).toContain(`[${MARKDOWN_ROOT_ATTR}='true'] pre {`);
    expect(adapted).toContain(`[${MARKDOWN_ROOT_ATTR}='true'] .shiki span`);
    expect(adapted).toContain(`[${MARKDOWN_ROOT_ATTR}='true'][data-theme='dark'] .shiki span`);

    const shadowCss = buildShadowReaderCss((url) => url);
    expect(shadowCss).toContain(':host {');
    expect(shadowCss).toContain('@font-face');
    expect(shadowCss).toContain('.lume-markdown');
    expect(shadowCss).toContain('overflow-x: auto !important');
    // Tailwind utilities must never be imported into the shadow stylesheet.
    expect(shadowCss).not.toContain('@tailwind');
    expect(shadowCss).not.toContain('tailwindcss');
  });
});

describe('local reader fonts', () => {
  it('bundles Source Serif 4, Inter and JetBrains Mono woff2 files', () => {
    const families = new Set(FONT_FACE_SOURCES.map((source) => source.family));
    expect(families).toEqual(new Set(['Source Serif 4', 'Inter', 'JetBrains Mono']));
    for (const source of FONT_FACE_SOURCES) {
      const file = path.join(root, 'src', 'assets', 'fonts', path.basename(source.url));
      expect(existsSync(file), file).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 4).toString('ascii'), source.url).toBe('wOF2');
    }
    expect(fontFamilyCssValue('serif')).toContain('Source Serif 4');
    expect(fontFamilyCssValue('sans')).toContain('Inter');
    expect(CODE_FONT_FAMILY).toContain('JetBrains Mono');
  });

  it('builds @font-face rules with resolved local URLs and no CDN', () => {
    const faceCss = buildFontFaceCss((url) => `https://app.local/assets/${url}`);
    expect(faceCss.split('@font-face').length - 1).toBe(6);
    expect(faceCss).toContain('font-family: "Source Serif 4"');
    expect(faceCss).toContain('font-family: "Inter"');
    expect(faceCss).toContain('font-family: "JetBrains Mono"');
    expect(faceCss).toContain('format("woff2")');
    expect(faceCss).not.toMatch(/https?:\/\/(?!app\.local)/);
    const full = buildReaderCss((url) => url);
    expect(full).toContain('@font-face');
    expect(full).toContain("[data-theme='oled']");
  });
});

describe('theme switching does not re-run Shiki', () => {
  it('leaves cached highlighted HTML untouched (theme is a CSS variable change)', async () => {
    const calls: string[] = [];
    const highlighter: CodeHighlighter = {
      highlight: async (_code, lang) => {
        calls.push(lang);
        return '<pre class="shiki" style="--shiki-light:#111;--shiki-dark:#eee"><code>x</code></pre>';
      },
    };
    const cache = new HighlightCache();
    const pre: { isConnected: boolean } = { isConnected: true };
    const fakePre = {
      querySelector: () => null,
      getAttribute: (name: string) => (name === 'class' ? 'language-python' : null),
      textContent: 'print(1)',
      isConnected: true,
      classList: { add: () => undefined },
      replaceWith: () => {
        pre.isConnected = false;
      },
    };
    const fakeDoc = {
      querySelectorAll: () => [fakePre],
      importNode: (node: unknown) => node,
      defaultView: {
        DOMParser: class {
          parseFromString() {
            return {
              querySelector: () => ({
                setAttribute: () => undefined,
              }),
            };
          }
        },
      },
    } as unknown as Document;

    await enhanceCodeBlocks(fakeDoc, highlighter, cache, 0);
    expect(calls).toEqual(['python']);
    expect(cache.get(0, 0, 'python', 'print(1)')).toContain('--shiki-light');
    expect(pre.isConnected).toBe(false);

    // A theme change only flips the data-theme attribute and CSS variables;
    // the cached HTML already contains both theme variables.
    const applyThemeSource = readFileSync(
      path.join(root, 'src', 'styles', 'reader-theme.ts'),
      'utf8',
    );
    const applyThemeBlock = /export function applyTheme[\s\S]*?\n}/.exec(applyThemeSource)?.[0] ?? '';
    expect(applyThemeBlock).toContain('dataset.theme');
    expect(applyThemeBlock).not.toMatch(/highlight|shiki|enhance/i);
  });
});
