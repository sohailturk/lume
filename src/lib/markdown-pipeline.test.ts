import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sanitizeMock } = vi.hoisted(() => ({
  sanitizeMock: vi.fn((html: string) => html),
}));

vi.mock('dompurify', () => ({
  default: { sanitize: sanitizeMock },
}));

import {
  headingsToToc,
  renderMarkdown,
  slugifyHeading,
} from './markdown-pipeline';

const root = path.resolve(import.meta.dirname, '..', '..');
const fixture = path.join(root, 'fixtures', 'sample-technical.md');
const identity = (html: string) => html;

describe('Markdown pipeline', () => {
  beforeEach(() => {
    sanitizeMock.mockClear();
    sanitizeMock.mockImplementation((html: string) => html);
  });

  it('renders the fixture with highlighted Python/Rust and clean unknown-language fallback', async () => {
    const source = readFileSync(fixture, 'utf8');
    const { html } = await renderMarkdown(source, { sanitizeHtml: identity });

    // Known languages are highlighted with dual-theme Shiki CSS variables.
    expect(html).toContain('<pre class="shiki');
    expect(html).toContain('--shiki-light');
    expect(html).toContain('--shiki-dark');
    expect(html).toMatch(/<span style="--shiki-light:#[0-9A-Fa-f]+[^"]*--shiki-dark:#/);
    const plainText = html.replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    expect(plainText).toContain('def greet(name: str) -> str:');
    expect(plainText).toContain('fn main() {');
    expect(html).toContain('LUME_MD_LONG_LINE_MARKER');

    // The unknown language renders as plain monospace text with no token colors.
    const unknownStart = html.indexOf('<h3 id="unknown-language">');
    const unknownBlock = html.slice(unknownStart, html.indexOf('</pre>', unknownStart) + 6);
    expect(unknownBlock).toContain('mystery -> (x) => x * 42');
    expect(unknownBlock).toContain('<pre class="shiki');
    expect(unknownBlock).toContain('class="line"');
    // Token spans in the fallback block carry no per-token Shiki colors.
    expect(unknownBlock).not.toMatch(/<span style="--shiki/);
    expect(unknownBlock).toContain('<span>mystery -> (x) => x * 42</span>');
    expect(html).not.toContain('undefined');
  });

  it('lazily highlights a non-bundled Shiki language in a Markdown fence', async () => {
    const { html } = await renderMarkdown('```yaml\nkey: value\nlist:\n  - one\n```', {
      sanitizeHtml: identity,
    });
    expect(html).toContain('<pre class="shiki');
    expect(html).toMatch(/<span style="--shiki-light:#/);
    expect(html).toContain('key');
  });

  it('disables raw HTML, enables linkify and keeps typographer off', async () => {
    const source =
      '<script>alert("x")</script>\n\nhttps://example.com\n\n"straight quotes" -- (c)';
    const { html } = await renderMarkdown(source, { sanitizeHtml: identity });
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<a href="https://example.com">https://example.com</a>');
    expect(html).toContain('&quot;straight quotes&quot;');
    expect(html).not.toContain('“');
    expect(html).toContain('--');
  });

  it('generates stable H1–H3 slugs and a nested TOC', async () => {
    const source = readFileSync(fixture, 'utf8');
    const { headings, html } = await renderMarkdown(source, { sanitizeHtml: identity });
    expect(headings).toEqual([
      { id: 'lume-technical-sample', text: 'Lume Technical Sample', level: 1 },
      { id: 'python-example', text: 'Python Example', level: 2 },
      { id: 'rust-example', text: 'Rust Example', level: 2 },
      { id: 'unknown-language', text: 'Unknown Language', level: 3 },
      { id: 'local-image', text: 'Local Image', level: 2 },
      { id: 'more-details', text: 'More Details', level: 3 },
    ]);
    expect(html).toContain('<h1 id="lume-technical-sample">');
    expect(html).toContain('<h2 id="python-example">');
    expect(html).toContain('<h3 id="more-details">');

    const toc = headingsToToc(headings);
    expect(toc).toHaveLength(1);
    expect(toc[0].label).toBe('Lume Technical Sample');
    expect(toc[0].href).toBe('#lume-technical-sample');
    expect(toc[0].subitems?.map((item) => item.label)).toEqual([
      'Python Example',
      'Rust Example',
      'Local Image',
    ]);
    expect(toc[0].subitems?.[1].subitems?.[0]).toEqual({
      label: 'Unknown Language',
      href: '#unknown-language',
    });
  });

  it('deduplicates duplicate heading slugs deterministically', async () => {
    const { headings } = await renderMarkdown('# Repeat\n\n## Repeat\n\n### Repeat\n\n## Repeat', {
      sanitizeHtml: identity,
    });
    expect(headings.map((heading) => heading.id)).toEqual([
      'repeat',
      'repeat-2',
      'repeat-3',
      'repeat-4',
    ]);
    expect(slugifyHeading('  Héllo, World!  ')).toBe('hello-world');
    expect(slugifyHeading('!!!')).toBe('section');
  });

  it('rewrites local image sources through the provided resolver', async () => {
    const seen: string[] = [];
    const { html } = await renderMarkdown(
      '![Diagram](./images/sample-diagram.png)',
      {
        sanitizeHtml: identity,
        resolveImageSrc: (src) => {
          seen.push(src);
          return `asset://localhost/${encodeURIComponent(src)}`;
        },
      },
    );
    expect(seen).toEqual(['./images/sample-diagram.png']);
    expect(html).toContain('src="asset://localhost/.%2Fimages%2Fsample-diagram.png"');
    expect(html).toContain('alt="Diagram"');
  });

  it('passes final HTML through the sanitizer (DOMPurify defense in depth)', async () => {
    const seen: string[] = [];
    const { html } = await renderMarkdown('```python\nprint(1)\n```', {
      sanitizeHtml: (raw) => {
        seen.push(raw);
        return `SANITIZED[${raw}]`;
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('<pre class="shiki');
    expect(seen[0]).toContain('--shiki-light');
    expect(html.startsWith('SANITIZED[')).toBe(true);
  });

  it('uses DOMPurify by default when no sanitizer is injected', async () => {
    sanitizeMock.mockReturnValueOnce('<p>purified</p>');
    const result = await renderMarkdown('# Heading');
    expect(sanitizeMock).toHaveBeenCalledTimes(1);
    expect(sanitizeMock.mock.calls[0][0]).toContain('<h1 id="heading">Heading</h1>');
    expect(result.html).toBe('<p>purified</p>');
  });
});
