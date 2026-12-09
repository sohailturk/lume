import { describe, expect, it } from 'vitest';
import { BUNDLED_LANGUAGES, highlightCode, normalizeLanguage } from './shiki';

describe('Shiki highlighting (dual-theme CSS variables)', () => {
  it('bundles the nine languages required by Locked Decision 10', () => {
    expect([...BUNDLED_LANGUAGES].sort()).toEqual(
      ['bash', 'css', 'html', 'javascript', 'json', 'markdown', 'python', 'rust', 'typescript'].sort(),
    );
  });

  it('emits --shiki-light and --shiki-dark variables instead of fixed colors', async () => {
    const html = await highlightCode('def greet(name):\n    return name', 'python');
    expect(html).not.toBeNull();
    expect(html).toContain('<pre class="shiki');
    expect(html).toContain('--shiki-light');
    expect(html).toContain('--shiki-dark');
    expect(html).toContain('class="line"');
  });

  it('highlights every bundled language', async () => {
    const samples: Record<(typeof BUNDLED_LANGUAGES)[number], string> = {
      typescript: 'const n: number = 1;',
      javascript: 'const n = 1;',
      json: '{"a": 1}',
      python: 'print(1)',
      rust: 'fn main() {}',
      bash: 'echo "hi"',
      markdown: '# Title\n\nText',
      html: '<div class="a">Hi</div>',
      css: '.a { color: red; }',
    };
    for (const lang of BUNDLED_LANGUAGES) {
      const html = await highlightCode(samples[lang], lang);
      expect(html, lang).not.toBeNull();
      expect(html, lang).toContain('shiki');
      expect(html, lang).toContain('--shiki-dark');
    }
  });

  it('normalizes common aliases such as ts and py', async () => {
    expect(normalizeLanguage('TS')).toBe('typescript');
    expect(normalizeLanguage('py')).toBe('python');
    expect(normalizeLanguage('  ')).toBeNull();

    const aliased = await highlightCode('print(1)', 'py');
    expect(aliased).not.toBeNull();
    expect(aliased).toContain('--shiki-dark');
  });

  it('lazy-loads a non-bundled Shiki language on demand', async () => {
    const html = await highlightCode('key: value\nlist:\n  - one', 'yaml');
    expect(html).not.toBeNull();
    expect(html).toContain('--shiki-dark');
  });

  it('returns null for an unknown language so the caller can fall back', async () => {
    expect(await highlightCode('function mystery(x) {}', 'unknownlang')).toBeNull();
  });
});
