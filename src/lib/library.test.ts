import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  coverExtensionFor,
  coverFileName,
  fallbackTitleFromPath,
  firstMarkdownH1,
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

  it('resolves author only for EPUB and empty for Markdown', () => {
    expect(resolveBookAuthor('epub', { name: 'Ada Lovelace' })).toBe('Ada Lovelace');
    expect(resolveBookAuthor('epub', undefined)).toBe('');
    expect(resolveBookAuthor('md', 'Ignored')).toBe('');
  });

  it('names cover files by media type and book id', () => {
    expect(coverExtensionFor('image/jpeg')).toBe('jpg');
    expect(coverExtensionFor('image/png; charset=binary')).toBe('png');
    expect(coverExtensionFor('image/webp')).toBe('webp');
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
