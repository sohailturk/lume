import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const pickMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('../lib/file-picker', () => ({
  pickBookFile: () => pickMock(),
}));

import { useLibraryStore } from '../stores/library';
import { useReaderStore } from '../stores/reader';

function resetStores() {
  invokeMock.mockReset();
  pickMock.mockReset();
  useReaderStore.getState().reset();
  useLibraryStore.setState({
    view: 'library',
    books: [],
    progressByBookId: {},
    loaded: false,
    error: null,
    pendingOpenPath: null,
    pendingAnnotationId: null,
    picker: pickMock,
    searchQuery: '',
    searchResults: { books: [], annotations: [] },
    searching: false,
    searchError: null,
    focusSearchNonce: 0,
  });
}

describe('UI failure toasts', () => {
  beforeEach(resetStores);

  it('shows a toast when the library fails to load or progress cannot be read', async () => {
    invokeMock.mockRejectedValueOnce(new Error('db offline'));
    await useLibraryStore.getState().loadBooks();
    expect(useLibraryStore.getState().error).toBe('db offline');
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Could not load library',
      detail: 'db offline',
    });

    resetStores();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'list_books') {
        return [
          {
            id: 'b1',
            title: 'Book',
            author: '',
            filePath: 'C:/books/b.epub',
            format: 'epub',
            coverPath: null,
            addedAt: 't',
            lastOpenedAt: null,
            exists: true,
          },
        ];
      }
      if (command === 'get_progress') throw new Error('progress unavailable');
      throw new Error(`unexpected ${command}`);
    });
    await useLibraryStore.getState().loadBooks();
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Could not load reading progress',
      detail: 'progress unavailable',
    });
  });

  it('shows a toast when the picker, delete, locate or search actions fail', async () => {
    pickMock.mockRejectedValueOnce(new Error('dialog crashed'));
    await useLibraryStore.getState().pickAndOpen();
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Could not open file picker',
      detail: 'dialog crashed',
    });

    resetStores();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'delete_book') throw new Error('delete failed');
      if (command === 'list_books') return [];
      throw new Error(`unexpected ${command}`);
    });
    await useLibraryStore.getState().deleteBook('missing');
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Could not delete book',
      detail: 'delete failed',
    });

    resetStores();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'list_books') return [];
      throw new Error(`unexpected ${command}`);
    });
    pickMock.mockRejectedValueOnce(new Error('picker failed'));
    await useLibraryStore.getState().locateBook('missing');
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Could not locate book file',
      detail: 'picker failed',
    });

    resetStores();
    invokeMock.mockRejectedValueOnce(new Error('fts corrupted'));
    await useLibraryStore.getState().runSearch('query');
    expect(useLibraryStore.getState().searchError).toBe('fts corrupted');
    expect(useReaderStore.getState().errorToast).toMatchObject({
      title: 'Library search failed',
      detail: 'fts corrupted',
    });
  });

  it('shows a toast when opening a missing book card or search result', () => {
    useLibraryStore.setState({
      books: [
        {
          id: 'b1',
          title: 'Gone Book',
          author: '',
          filePath: 'C:/gone.epub',
          format: 'epub',
          coverPath: null,
          addedAt: 't',
          lastOpenedAt: null,
          exists: false,
        },
      ],
    });
    const book = useLibraryStore.getState().books[0]!;
    useLibraryStore.getState().openBook(book);
    expect(useReaderStore.getState().errorToast?.title).toBe('Could not open book');
    expect(useReaderStore.getState().errorToast?.detail).toMatch(/File not found/);

    useReaderStore.getState().dismissToast();
    useLibraryStore.getState().openSearchBook(book);
    expect(useReaderStore.getState().errorToast?.title).toBe('Could not open book');

    useReaderStore.getState().dismissToast();
    useLibraryStore.getState().openAnnotationResult({
      id: 'a1',
      bookId: 'b1',
      bookTitle: 'Gone Book',
      anchor: 'cfi',
      selectedText: 'text',
      note: '',
      color: 'yellow',
      createdAt: 't',
    });
    expect(useReaderStore.getState().errorToast?.title).toBe('Could not open annotation');
  });
});
