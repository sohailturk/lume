import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BlobReader,
  TextWriter,
  ZipReader,
  configure,
  type ZipEntry,
} from '../vendor/foliate-js/vendor/zip.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const fixture = (name: string) => path.join(root, 'fixtures', name);

configure({ useWebWorkers: false });

async function readZip(relativePath: string): Promise<Map<string, ZipEntry>> {
  const bytes = readFileSync(fixture(relativePath));
  const reader = new ZipReader(new BlobReader(new Blob([bytes])));
  const entries = await reader.getEntries();
  return new Map(entries.map((entry) => [entry.filename, entry]));
}

async function entryText(entry: ZipEntry): Promise<string> {
  return (await entry.getData(new TextWriter())) as string;
}

describe('fixtures', () => {
  it('creates every required fixture file', () => {
    for (const name of [
      'sample-code.epub',
      'sample-technical.md',
      'script-test.epub',
      'large.epub',
      'corrupt.epub',
      'images/sample-diagram.png',
    ]) {
      expect(existsSync(fixture(name)), name).toBe(true);
      expect(statSync(fixture(name)).size, name).toBeGreaterThan(0);
    }
  });

  it('sample-code.epub is a DRM-free EPUB with a long code line and an unknown language block', async () => {
    const bytes = readFileSync(fixture('sample-code.epub'));
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');

    const entries = await readZip('sample-code.epub');
    const names = [...entries.keys()];
    expect(names[0]).toBe('mimetype');
    expect(names).toContain('META-INF/container.xml');
    expect(names).toContain('OEBPS/content.opf');
    expect(names).toContain('OEBPS/nav.xhtml');
    for (const entry of entries.values()) {
      expect(entry.encrypted ?? false, `${entry.filename} must not be encrypted`).toBe(false);
    }
    expect(await entryText(entries.get('mimetype')!)).toBe('application/epub+zip');

    const opf = await entryText(entries.get('OEBPS/content.opf')!);
    expect(opf).toContain('<dc:title>Sample Code</dc:title>');
    expect(opf).toContain('<dc:creator>Lume Fixtures</dc:creator>');
    expect(opf).not.toContain('encryption.xml');

    const nav = await entryText(entries.get('OEBPS/nav.xhtml')!);
    expect(nav).toContain('text/ch1.xhtml');
    expect(nav).toContain('text/ch2.xhtml');
    expect(nav).toContain('text/ch3.xhtml');

    const ch1 = await entryText(entries.get('OEBPS/text/ch1.xhtml')!);
    expect(ch1).toContain('Chapter 1: Getting Started');
    expect(ch1).toContain('LUME_CH1_MARKER');

    const ch2 = await entryText(entries.get('OEBPS/text/ch2.xhtml')!);
    expect(ch2).toContain('class="language-python"');
    expect(ch2).toContain('class="language-rust"');
    const longLine = ch2.split('\n').find((line) => line.includes('LUME_LONG_LINE_MARKER'));
    expect(longLine).toBeDefined();
    expect(longLine!.length).toBeGreaterThan(250);
    // The long line must be a single line inside the code block (no wrapping/newline breaks).
    expectsSingleLongLine(ch2);

    const ch3 = await entryText(entries.get('OEBPS/text/ch3.xhtml')!);
    expect(ch3).toContain('class="language-unknownlang"');
    expect(ch3).toContain('LUME_CH3_MARKER');
  });

  it('script-test.epub contains JavaScript that tries to touch the parent window', async () => {
    const entries = await readZip('script-test.epub');
    const chapter = await entryText(entries.get('OEBPS/text/ch1.xhtml')!);
    expect(chapter).toContain('<script>');
    expect(chapter).toContain('__LUME_SCRIPT_RAN__');
    expect(chapter).toContain('onload=');
    expect(chapter).toContain('JavaScript did not execute.');
    expect(entries.has('OEBPS/evil.js')).toBe(true);
  });

  it('large.epub is about 10 MB with many chapters', async () => {
    const size = statSync(fixture('large.epub')).size;
    expect(size).toBeGreaterThanOrEqual(9.5 * 1024 * 1024);
    expect(size).toBeLessThanOrEqual(10.5 * 1024 * 1024);

    const entries = await readZip('large.epub');
    const chapterNames = [...entries.keys()].filter((name) => /^OEBPS\/text\/ch\d+\.xhtml$/.test(name));
    expect(chapterNames.length).toBeGreaterThanOrEqual(40);
    const first = await entryText(entries.get('OEBPS/text/ch1.xhtml')!);
    expect(first).toContain('LUME_LARGE_CHAPTER_1');
    const last = await entryText(entries.get(`OEBPS/text/ch${chapterNames.length}.xhtml`)!);
    expect(last).toContain(`LUME_LARGE_CHAPTER_${chapterNames.length}`);
  });

  it('corrupt.epub is invalid and not a zip/EPUB', () => {
    const bytes = readFileSync(fixture('corrupt.epub'));
    const looksLikeZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
    expect(looksLikeZip).toBe(false);
    expect(bytes.toString('utf8')).toMatch(/not an EPUB/i);
  });

  it('sample-technical.md has H1-H3 headings, Python/Rust/unknown fences, and a local image', () => {
    const md = readFileSync(fixture('sample-technical.md'), 'utf8');
    expect(md).toMatch(/^# .+$/m);
    expect(md).toMatch(/^## .+$/m);
    expect(md).toMatch(/^### .+$/m);
    expect(md).toContain('```python');
    expect(md).toContain('```rust');
    expect(md).toContain('```unknownlang');
    expect(md).toContain('![Lume sample diagram](./images/sample-diagram.png)');
    expect(md.split('\n').some((line) => line.includes('LUME_MD_LONG_LINE_MARKER') && line.length > 150)).toBe(true);

    const png = readFileSync(fixture('images/sample-diagram.png'));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(320);
    expect(png.readUInt32BE(20)).toBe(160);
  });
});

function expectsSingleLongLine(chapter: string) {
  const match = chapter.match(/<code class="language-python">([\s\S]*?)<\/code>/);
  expect(match).not.toBeNull();
  const code = match![1];
  const longLine = code.split('\n').find((line) => line.includes('LUME_LONG_LINE_MARKER'));
  expect(longLine).toBeDefined();
  expect(longLine!.trim().length).toBeGreaterThan(250);
}
