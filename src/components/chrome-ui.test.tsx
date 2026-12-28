import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './Button';
import { ICON_NAMES, Icon, LumeMark } from './Icon';

const componentsDir = import.meta.dirname;
const stylesDir = path.join(componentsDir, '..', 'styles');

const textOf = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('icon set', () => {
  it('renders every icon as a decorative inline SVG inheriting currentColor', () => {
    for (const name of ICON_NAMES) {
      const markup = renderToStaticMarkup(<Icon name={name} />);
      expect(markup, name).toContain('<svg');
      expect(markup, name).toContain('viewBox="0 0 24 24"');
      expect(markup, name).toContain(`data-icon="${name}"`);
      expect(markup, name).toContain('aria-hidden="true"');
      expect(markup, name).toContain('focusable="false"');
      expect(markup, name).toContain('stroke="currentColor"');
      expect(markup, name).toContain('fill="none"');
      expect(textOf(markup), name).toBe('');
    }
  });

  it('honors size and stroke width and keeps icons decorative', () => {
    const markup = renderToStaticMarkup(<Icon name="search" size={22} strokeWidth={2.2} />);
    expect(markup).toContain('width="22"');
    expect(markup).toContain('height="22"');
    expect(markup).toContain('stroke-width="2.2"');
    expect(markup).toContain('aria-hidden="true"');
  });

  it('renders the Lume mark as a gradient tile with decorative glyph', () => {
    const markup = renderToStaticMarkup(<LumeMark size={26} />);
    expect(markup).toContain('class="lume-mark"');
    expect(markup).toContain('data-testid="lume-mark"');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('style="width:26px;height:26px"');
    expect(markup).toContain('<svg');
  });
});

describe('shared Button', () => {
  it('renders an icon plus label with the requested variant and size', () => {
    const markup = renderToStaticMarkup(
      <Button variant="primary" icon="book-plus" data-testid="add">
        Add Book
      </Button>,
    );
    expect(markup).toMatch(/^<button[^>]*type="button"/);
    expect(markup).toContain('data-testid="add"');
    expect(markup).toContain('data-variant="primary"');
    expect(markup).toContain('data-active="false"');
    expect(markup).toContain('class="lume-btn lume-btn-primary"');
    expect(markup).toContain('data-icon="book-plus"');
    expect(markup).toContain('<span class="lume-btn-label">Add Book</span>');
  });

  it('supports icon-only, trailing icon, active and small variants', () => {
    const iconOnly = renderToStaticMarkup(
      <Button icon="close" variant="ghost" size="iconSm" aria-label="Close" />,
    );
    expect(iconOnly).toContain('class="lume-btn lume-btn-ghost lume-btn-icon lume-btn-sm"');
    expect(iconOnly).toContain('aria-label="Close"');
    expect(iconOnly).not.toContain('lume-btn-label');

    const trailing = renderToStaticMarkup(
      <Button iconRight="chevron-right" active>
        Next
      </Button>,
    );
    expect(trailing).toContain('data-active="true"');
    expect(trailing).toContain('data-icon="chevron-right"');
    expect(trailing).toContain('<span class="lume-btn-label">Next</span>');
  });
});

describe('app chrome stylesheet', () => {
  const chromeCss = readFileSync(path.join(stylesDir, 'app-chrome.css'), 'utf8');
  const indexCss = readFileSync(path.join(stylesDir, '..', 'index.css'), 'utf8');

  it('defines the button variants, states, fields and mark', () => {
    for (const token of [
      '.lume-btn {',
      '.lume-btn-primary {',
      '.lume-btn-secondary {',
      '.lume-btn-soft {',
      '.lume-btn-ghost {',
      '.lume-btn-danger {',
      '.lume-btn-icon {',
      '.lume-btn-sm {',
      ".lume-btn[data-active='true'] {",
      '.lume-btn:focus-visible {',
      '.lume-btn:disabled {',
      '.lume-btn-primary:hover:not(:disabled) {',
      '.lume-btn:active:not(:disabled) {',
      '.lume-input {',
      '.lume-field-icon {',
      '.lume-range {',
      '.lume-mark {',
      '.lume-topbar {',
    ]) {
      expect(chromeCss, token).toContain(token);
    }
    expect(indexCss.indexOf('app-chrome.css')).toBeGreaterThan(
      indexCss.indexOf('reader-theme.css'),
    );
  });

  it('never styles reader content from the app chrome stylesheet', () => {
    expect(chromeCss).not.toContain('[data-lume-reader');
    expect(chromeCss).not.toContain('.lume-markdown');
    expect(chromeCss).not.toContain('@tailwind');
    // Every selector in the stylesheet is scoped to app chrome classes.
    const selectors = chromeCss
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .map((rule) => rule.split('{')[0]?.trim() ?? '')
      .filter((selector) => selector.length > 0 && !selector.startsWith('@'));
    for (const selector of selectors) {
      for (const part of selector.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        expect(trimmed, trimmed).toMatch(/lume-|\[data-theme=/);
      }
    }
  });
});

describe('app components use proper icons instead of text glyphs', () => {
  const files = [
    'Reader.tsx',
    'Library.tsx',
    'WindowControls.tsx',
    'TocDrawer.tsx',
    'SearchPanel.tsx',
    'AnnotationsDrawer.tsx',
    'HighlightToolbar.tsx',
    'ReaderSettings.tsx',
    'ErrorToast.tsx',
  ];

  it('contains no arrow/cross/chevron text glyphs in place of icons', () => {
    for (const file of files) {
      const source = readFileSync(path.join(componentsDir, file), 'utf8');
      for (const glyph of ['▲', '▼', '‹', '›', '×']) {
        expect(source.includes(glyph), `${file} still uses ${glyph}`).toBe(false);
      }
      expect(source, file).toContain("from './Icon'");
    }
  });
});
