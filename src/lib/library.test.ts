import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  coverExtensionFor,
  coverFileName,
  fallbackTitleFromPath,
  firstMarkdownH1,
  firstPlainTextLine,
  generateUuidV4,
  metaText,
  relinkBookPath,
  resolveBookAuthor,
  resolveBookTitle,
  type LibraryBook,
} from './library';

const fixtureMd = readFileSync(
  path.resolve(__dirname, '../../fixtures/sample-technical.md'),
  'utf8',
);

describe('library metadata helpers', () => {
  it('extracts text from foliate metadata shapes', () => {
    expect(metaText('Title')).toBe('Title');
    expect(metaText({ en: 'English Title', ja: '日本語' })).toBe('English Title');
    expect(metaText({ name: 'Jane Doe', role: 'aut' })).toBe('Jane Doe');
    expect(metaText([{ name: 'A' }, { name: 'B' }])).toBe('A, B');
    expect(metaText(null)).toBe('');
    expect(metaText(undefined)).toBe('');
  });

  it('takes the Markdown title from the first H1 and falls back to the filename', () => {
    expect(firstMarkdownH1(fixtureMd)).toBe('Lume Technical Sample');
    expect(firstMarkdownH1('# Title\n\n## Sub')).toBe('Title');
    expect(firstMarkdownH1('```md\n# Not a heading\n```\n# Real')).toBe('Real');
    expect(firstMarkdownH1('## Only H2')).toBeNull();
    expect(fallbackTitleFromPath('C:\\books\\my-notes.md')).toBe('my-notes');
    expect(fallbackTitleFromPath('/books/no-extension')).toBe('no-extension');

    expect(
      resolveBookTitle({ filePath: 'C:/books/a.md', format: 'md', markdownSource: fixtureMd }),
    ).toBe('Lume Technical Sample');
    expect(
      resolveBookTitle({ filePath: 'C:/books/plain-notes.md', format: 'md', markdownSource: 'no heading' }),
    ).toBe('plain-notes');
    expect(
      resolveBookTitle({
        filePath: 'C:/books/a.epub',
        format: 'epub',
        epubTitle: { en: 'Book Title' },
      }),
    ).toBe('Book Title');
    expect(resolveBookTitle({ filePath: 'C:/books/untitled.epub', format: 'epub' })).toBe(
      'untitled',
    );
  });

  it('takes the TXT title from the first non-empty line and ignores its markup', () => {
    expect(firstPlainTextLine('\n  \n  My Plain Title  \nBody')).toBe('My Plain Title');
    expect(firstPlainTextLine('<h1>Not a heading</h1>\nBody')).toBe('<h1>Not a heading</h1>');
    expect(firstPlainTextLine('   \n\n')).toBeNull();
    expect(
      resolveBookTitle({ filePath: 'C:/books/a.txt', format: 'txt', markdownSource: '\n# Not MD\nText' }),
    ).toBe('# Not MD');
    expect(
      resolveBookTitle({ filePath: 'C:/books/blank.txt', format: 'txt', markdownSource: '  \n' }),
    ).toBe('blank');
  });

  it('uses metadata titles for foliate formats and filename for CBZ', () => {
    expect(
      resolveBookTitle({ filePath: 'C:/books/a.mobi', format: 'mobi', epubTitle: 'MOBI Title' }),
    ).toBe('MOBI Title');
    expect(
      resolveBookTitle({ filePath: 'C:/books/a.fb2', format: 'fb2', epubTitle: { en: 'FB2 Title' } }),
    ).toBe('FB2 Title');
    expect(
      resolveBookTitle({ filePath: 'C:/books/a.azw3', format: 'azw3' }),
    ).toBe('a');
    // comic-book.js puts the archive filename (including extension) in metadata.
    expect(
      resolveBookTitle({ filePath: 'C:/books/My Comic.cbz', format: 'cbz', epubTitle: 'My Comic.cbz' }),
    ).toBe('My Comic');
  });

  it('resolves author for EPUB, MOBI, AZW3 and FB2, and empty otherwise', () => {
    expect(resolveBookAuthor('epub', { name: 'Ada Lovelace' })).toBe('Ada Lovelace');
    expect(resolveBookAuthor('epub', undefined)).toBe('');
    expect(resolveBookAuthor('mobi', { name: 'MOBI Author' })).toBe('MOBI Author');
    expect(resolveBookAuthor('azw3', [{ name: 'A' }, { name: 'B' }])).toBe('A, B');
    expect(resolveBookAuthor('fb2', [{ name: 'FB2 Author' }])).toBe('FB2 Author');
    expect(resolveBookAuthor('md', 'Ignored')).toBe('');
    expect(resolveBookAuthor('txt', 'Ignored')).toBe('');
    expect(resolveBookAuthor('cbz', 'Ignored')).toBe('');
  });

  it('names cover files by media type and book id', () => {
    expect(coverExtensionFor('image/jpeg')).toBe('jpg');
    expect(coverExtensionFor('image/png; charset=binary')).toBe('png');
    expect(coverExtensionFor('image/webp')).toBe('webp');
    expect(coverExtensionFor('image/bmp')).toBe('bmp');
    expect(coverExtensionFor('image/avif')).toBe('avif');
    expect(coverExtensionFor('image/jxl')).toBe('jxl');
    expect(coverExtensionFor('application/octet-stream')).toBe('jpg');
    expect(coverFileName('1234-abc_XY', 'image/png')).toBe('cover-1234-abc_XY.png');
    expect(coverFileName('../../evil', 'image/png')).toBe('cover-evil.png');
  });

  it('generates UUID v4 values', () => {
    const id = generateUuidV4();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(generateUuidV4()).not.toBe(id);
  });
});

describe('relinkBookPath', () => {
  const book = (filePath: string): LibraryBook => ({
    id: 'book-1',
    title: 'Book',
    author: '',
    filePath,
    format: 'epub',
    coverPath: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    lastOpenedAt: null,
    exists: true,
  });

  it('updates the path with the picked file', async () => {
    const calls: [string, string][] = [];
    const updated = await relinkBookPath('book-1', {
      pick: async () => 'C:/new/location.epub',
      update: async (id, filePath) => {
        calls.push([id, filePath]);
        return book(filePath);
      },
    });
    expect(updated?.filePath).toBe('C:/new/location.epub');
    expect(calls).toEqual([['book-1', 'C:/new/location.epub']]);
  });

  it('does nothing when the picker is cancelled', async () => {
    let called = false;
    const result = await relinkBookPath('book-1', {
      pick: async () => null,
      update: async () => {
        called = true;
        return book('never');
      },
    });
    expect(result).toBeNull();
    expect(called).toBe(false);
  });
});
