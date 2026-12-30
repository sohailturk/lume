import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

const { registerBookInLibrary } = await import('./library-import');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('registerBookInLibrary', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === 'save_cover') return `C:/data/covers/${args.fileName}`;
      if (command === 'import_book') {
        const book = args.book as Record<string, unknown>;
        return { ...book, exists: true };
      }
      if (command === 'mark_book_opened') return undefined;
      throw new Error(`unexpected command ${command}`);
    });
  });

  it('imports an EPUB with foliate metadata and saves its cover to app data', async () => {
    const book = {
      metadata: { title: { en: 'Sample Code' }, author: { name: 'Lume Fixtures' } },
      getCover: async () => ({
        size: 4,
        type: 'image/png',
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      }),
    };
    const result = await registerBookInLibrary({
      path: 'C:/books/a.epub',
      format: 'epub',
      epubBook: book,
      now: '2026-01-01T00:00:00.000Z',
    });

    expect(result.id).toMatch(UUID_RE);
    expect(result.title).toBe('Sample Code');
    expect(result.author).toBe('Lume Fixtures');
    expect(result.format).toBe('epub');
    expect(result.coverPath).toBe(`C:/data/covers/cover-${result.id}.png`);
    expect(result.lastOpenedAt).toBe('2026-01-01T00:00:00.000Z');

    const saveCover = invokeMock.mock.calls.find(([command]) => command === 'save_cover');
    expect(saveCover?.[1]).toEqual({
      fileName: `cover-${result.id}.png`,
      data: [1, 2, 3, 4],
    });
    const importCall = invokeMock.mock.calls.find(([command]) => command === 'import_book');
    expect(importCall?.[1]).toMatchObject({
      book: {
        id: result.id,
        filePath: 'C:/books/a.epub',
        coverPath: result.coverPath,
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(invokeMock).toHaveBeenCalledWith('mark_book_opened', {
      id: result.id,
      openedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('imports Markdown with the first H1 title, no author and no cover', async () => {
    const result = await registerBookInLibrary({
      path: 'C:/books/notes.md',
      format: 'md',
      markdownSource: '# Notes Title\n\nBody',
      now: '2026-01-02T00:00:00.000Z',
    });
    expect(result.title).toBe('Notes Title');
    expect(result.author).toBe('');
    expect(result.coverPath).toBeNull();
    expect(invokeMock.mock.calls.some(([command]) => command === 'save_cover')).toBe(false);
  });

  it('imports MOBI, AZW3, FB2 and CBZ with foliate metadata and covers', async () => {
    for (const format of ['mobi', 'azw3', 'fb2', 'cbz'] as const) {
      invokeMock.mockClear();
      const book = {
        metadata: {
          title: format === 'cbz' ? 'Comic.cbz' : `${format.toUpperCase()} Title`,
          // CBZ gets its title from the archive filename, not metadata.
          author: format === 'cbz' ? undefined : { name: 'Format Author' },
        },
        getCover: async () => ({
          size: 3,
          type: 'image/jpeg',
          arrayBuffer: async () => new Uint8Array([7, 8, 9]).buffer,
        }),
      };
      const result = await registerBookInLibrary({
        path: `C:/books/file.${format}`,
        format,
        epubBook: book,
        now: '2026-01-03T00:00:00.000Z',
      });
      expect(result.title, format).toBe(
        format === 'cbz' ? 'file' : `${format.toUpperCase()} Title`,
      );
      expect(result.author, format).toBe(format === 'cbz' ? '' : 'Format Author');
      expect(result.format, format).toBe(format);
      expect(result.coverPath, format).toBe(`C:/data/covers/cover-${result.id}.jpg`);
      expect(
        invokeMock.mock.calls.some(([command]) => command === 'save_cover'),
        format,
      ).toBe(true);
    }
  });

  it('imports TXT with the first non-empty line as title, no author and no cover', async () => {
    const result = await registerBookInLibrary({
      path: 'C:/books/plain.txt',
      format: 'txt',
      markdownSource: '\n\n  Plain Text Title  \nBody <b>literal</b>',
      now: '2026-01-04T00:00:00.000Z',
    });
    expect(result.title).toBe('Plain Text Title');
    expect(result.author).toBe('');
    expect(result.coverPath).toBeNull();
    expect(invokeMock.mock.calls.some(([command]) => command === 'save_cover')).toBe(false);
  });

  it('falls back to the file name and still imports when cover extraction fails', async () => {
    const book = {
      metadata: {},
      getCover: async () => {
        throw new Error('corrupt cover');
      },
    };
    const result = await registerBookInLibrary({
      path: 'C:/books/untitled.epub',
      format: 'epub',
      epubBook: book,
    });
    expect(result.title).toBe('untitled');
    expect(result.author).toBe('');
    expect(result.coverPath).toBeNull();
  });
});
