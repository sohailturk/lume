import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BlobReader,
  BlobWriter,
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
      'sample.mobi',
      'sample.azw3',
      'sample.fb2',
      'sample.cbz',
      'sample.txt',
      'script-test.mobi',
      'script-test.azw3',
      'script-test.fb2',
      'script-test.cbz',
      'script-test.txt',
      'drm.mobi',
      'drm.azw3',
      'corrupt.mobi',
      'corrupt.azw3',
      'corrupt.fb2',
      'corrupt.cbz',
      'corrupt.txt',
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

  it('sample.mobi and sample.azw3 are DRM-free PDB books with markers, metadata and a cover', () => {
    const mobi = readFileSync(fixture('sample.mobi'));
    const azw3 = readFileSync(fixture('sample.azw3'));
    for (const [name, bytes, version] of [
      ['sample.mobi', mobi, 6],
      ['sample.azw3', azw3, 8],
    ] as const) {
      expect(bytes.subarray(60, 68).toString('latin1'), name).toBe('BOOKMOBI');
      const recordStart = bytes.readUInt32BE(78);
      const record0 = bytes.subarray(recordStart);
      expect(record0.readUInt16BE(12), `${name} encryption must be 0`).toBe(0);
      expect(record0.subarray(16, 20).toString('latin1'), name).toBe('MOBI');
      expect(record0.readUInt32BE(36), `${name} MOBI version`).toBe(version);
      expect(bytes.toString('latin1'), name).toMatch(/EXTH/);
    }
    expect(mobi.toString('latin1')).toContain('LUME_MOBI_CH1_MARKER');
    expect(mobi.toString('latin1')).toContain('LUME_MOBI_CH2_MARKER');
    expect(mobi.toString('latin1')).toContain('Searchable MOBI phrase');
    expect(mobi.toString('latin1')).not.toContain('Malformed');
    const coverStart = mobi.readUInt32BE(78 + 2 * 8);
    expect([...mobi.subarray(coverStart, coverStart + 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(azw3.toString('latin1')).toContain('LUME_AZW3_CH1_MARKER');
    expect(azw3.toString('latin1')).toContain('LUME_AZW3_CH2_MARKER');
    expect(azw3.toString('latin1')).toContain('Searchable AZW3 phrase');
    expect(azw3.toString('latin1')).toContain('INDX');
  });

  it('drm.mobi and drm.azw3 declare non-zero PalmDOC encryption', () => {
    for (const name of ['drm.mobi', 'drm.azw3']) {
      const bytes = readFileSync(fixture(name));
      expect(bytes.subarray(60, 68).toString('latin1'), name).toBe('BOOKMOBI');
      const recordStart = bytes.readUInt32BE(78);
      expect(bytes.readUInt16BE(recordStart + 12), `${name} encryption`).toBe(2);
    }
  });

  it('sample.fb2 has metadata, two sections, a binary cover and markers', () => {
    const fb2 = readFileSync(fixture('sample.fb2'), 'utf8');
    expect(fb2).toContain('<FictionBook');
    expect(fb2).toContain('<book-title>Lume FB2 Sample</book-title>');
    expect(fb2).toContain('<first-name>FB2</first-name><last-name>Author</last-name>');
    expect(fb2).toContain('LUME_FB2_CH1_MARKER');
    expect(fb2).toContain('LUME_FB2_CH2_MARKER');
    expect(fb2).toContain('Searchable FB2 phrase');
    expect(fb2).toContain('<coverpage><image l:href="#cover.png"/></coverpage>');
    expect(fb2).toMatch(/<binary id="cover.png" content-type="image\/png">iVBOR/);
  });

  it('sample.cbz is a zip of three numbered PNG pages in order', async () => {
    expect(readFileSync(fixture('sample.cbz')).subarray(0, 2).toString('latin1')).toBe('PK');
    const entries = await readZip('sample.cbz');
    const names = [...entries.keys()].filter((name) => name.endsWith('.png')).sort();
    expect(names).toEqual(['01-page.png', '02-page.png', '03-page.png']);
    const first = (await entries.get('01-page.png')!.getData(new BlobWriter('image/png'))) as Blob;
    const firstBytes = Buffer.from(await first.arrayBuffer());
    expect([...firstBytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(firstBytes.readUInt32BE(16)).toBe(300);
    const third = (await entries.get('03-page.png')!.getData(new BlobWriter('image/png'))) as Blob;
    expect(Buffer.from(await third.arrayBuffer()).readUInt32BE(16)).toBe(380);
  });

  it('sample.txt is plain text with literal markup and markers', () => {
    const txt = readFileSync(fixture('sample.txt'), 'utf8');
    expect(txt.split('\n')[0]).toBe('Lume TXT Sample');
    expect(txt).toContain('LUME_TXT_MARKER');
    expect(txt).toContain('<script>window.top.__LUME_SCRIPT_RAN__ = true</script>');
    expect(txt).toContain('# Not a heading');
    expect(txt).toContain('Searchable TXT phrase');
    expect(txt).toContain('LUME_TXT_END_MARKER');
  });

  it('script-test fixtures carry scripts/handlers that must not execute', async () => {
    for (const name of ['script-test.mobi', 'script-test.azw3', 'script-test.fb2']) {
      const text = readFileSync(fixture(name)).toString('latin1');
      expect(text, name).toContain('__LUME_SCRIPT_RAN__');
      expect(text, name).toContain('LUME_SCRIPT_STATIC');
    }
    const cbzEntries = await readZip('script-test.cbz');
    const svg = await entryText(cbzEntries.get('01-page.svg')!);
    expect(svg).toContain('__LUME_SCRIPT_RAN__');
    expect(svg).toContain('onload=');
    const html = await entryText(cbzEntries.get('evil.html')!);
    expect(html).toContain('<script>');
    const txt = readFileSync(fixture('script-test.txt'), 'utf8');
    expect(txt).toContain('<script>');
    expect(txt).toContain('onerror=');
    expect(txt).toContain('LUME_SCRIPT_STATIC');
  });

  it('corrupt fixtures are invalid for their formats', () => {
    for (const name of ['corrupt.mobi', 'corrupt.azw3', 'corrupt.cbz']) {
      const bytes = readFileSync(fixture(name));
      expect(bytes.subarray(60, 68).toString('latin1'), name).not.toBe('BOOKMOBI');
      expect(bytes.subarray(0, 2).toString('latin1'), name).not.toBe('PK');
    }
    expect(readFileSync(fixture('corrupt.fb2'), 'utf8')).not.toContain('<FictionBook');
    expect(readFileSync(fixture('corrupt.txt')).includes(0x00)).toBe(true);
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
