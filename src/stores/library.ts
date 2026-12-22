import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { pickBookFile } from '../lib/file-picker';
import { relinkBookPath, type LibraryBook } from '../lib/library';
import {
  EMPTY_LIBRARY_SEARCH,
  type AnnotationSearchResult,
  type LibrarySearchResults,
} from '../lib/library-search';
import type { Book, ReadingProgress } from '../types';
import { useReaderStore } from './reader';

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportError(title: string, error: unknown): string {
  const detail = errorDetail(error) || 'Unknown error';
  useReaderStore.getState().showError(title, detail);
  return detail;
}

export type LibraryView = 'library' | 'reader';

export interface LibraryState {
  view: LibraryView;
  books: LibraryBook[];
  progressByBookId: Record<string, number>;
  loaded: boolean;
  error: string | null;
  pendingOpenPath: string | null;
  pendingAnnotationId: string | null;
  /** Injectable picker so tests can locate files without a native dialog. */
  picker: () => Promise<string | null>;

  searchQuery: string;
  searchResults: LibrarySearchResults;
  searching: boolean;
  searchError: string | null;
  focusSearchNonce: number;

  loadBooks: () => Promise<void>;
  pickAndOpen: () => Promise<void>;
  requestOpenPath: (path: string) => void;
  consumePendingOpen: () => void;
  openBook: (book: LibraryBook) => void;
  setView: (view: LibraryView) => void;
  deleteBook: (id: string) => Promise<void>;
  locateBook: (id: string) => Promise<LibraryBook | null>;

  runSearch: (query: string) => Promise<void>;
  clearSearch: () => void;
  openSearchBook: (book: Book) => void;
  openAnnotationResult: (result: AnnotationSearchResult) => void;
  consumePendingAnnotation: () => void;
  focusLibrarySearch: () => void;
}

let searchSequence = 0;

export const useLibraryStore = create<LibraryState>((set, get) => ({
  view: 'library',
  books: [],
  progressByBookId: {},
  loaded: false,
  error: null,
  pendingOpenPath: null,
  pendingAnnotationId: null,
  picker: pickBookFile,

  searchQuery: '',
  searchResults: EMPTY_LIBRARY_SEARCH,
  searching: false,
  searchError: null,
  focusSearchNonce: 0,

  loadBooks: async () => {
    try {
      const books = await invoke<LibraryBook[]>('list_books');
      let progressFailed = false;
      let progressFailure: unknown = null;
      const progressEntries = await Promise.all(
        books.map(async (book) => {
          try {
            const progress = await invoke<ReadingProgress | null>('get_progress', {
              bookId: book.id,
            });
            return [book.id, progress?.scrollPercent ?? 0] as const;
          } catch (error) {
            progressFailed = true;
            progressFailure = error;
            return [book.id, 0] as const;
          }
        }),
      );
      set({
        books,
        progressByBookId: Object.fromEntries(progressEntries),
        loaded: true,
        error: null,
      });
      if (progressFailed) {
        reportError('Could not load reading progress', progressFailure);
      }
    } catch (error) {
      const detail = reportError('Could not load library', error);
      console.warn('Failed to load library', error);
      set({ loaded: true, error: detail });
    }
  },

  pickAndOpen: async () => {
    try {
      const path = await get().picker();
      if (path) get().requestOpenPath(path);
    } catch (error) {
      const detail = reportError('Could not open file picker', error);
      console.warn('Failed to open file picker', error);
      set({ error: detail || 'Could not open file picker' });
    }
  },

  requestOpenPath: (path) =>
    set({ view: 'reader', pendingOpenPath: path, pendingAnnotationId: null }),
  consumePendingOpen: () => set({ pendingOpenPath: null }),

  openBook: (book) => {
    if (!book.exists) {
      useReaderStore
        .getState()
        .showError(
          'Could not open book',
          `File not found for "${book.title}". Locate the file to open it.`,
        );
      return;
    }
    set({ view: 'reader', pendingOpenPath: book.filePath, pendingAnnotationId: null });
  },

  setView: (view) => set({ view }),

  deleteBook: async (id) => {
    try {
      await invoke('delete_book', { id });
    } catch (error) {
      console.warn('Failed to delete book', error);
      set({ error: reportError('Could not delete book', error) });
    }
    await get().loadBooks();
    const query = get().searchQuery.trim();
    if (query) await get().runSearch(get().searchQuery);
  },

  locateBook: async (id) => {
    try {
      const updated = await relinkBookPath(id, {
        pick: get().picker,
        update: (bookId, filePath) =>
          invoke<LibraryBook>('update_book_path', { id: bookId, filePath }),
      });
      await get().loadBooks();
      return updated;
    } catch (error) {
      console.warn('Failed to locate book file', error);
      set({ error: reportError('Could not locate book file', error) });
      await get().loadBooks();
      return null;
    }
  },

  runSearch: async (query) => {
    const trimmed = query.trim();
    const sequence = (searchSequence += 1);
    set({ searchQuery: query, searchError: null });
    if (!trimmed) {
      set({ searchResults: EMPTY_LIBRARY_SEARCH, searching: false, searchError: null });
      return;
    }
    set({ searching: true });
    try {
      const results = await invoke<LibrarySearchResults>('search_library', {
        query: trimmed,
      });
      if (sequence !== searchSequence) return;
      set({ searchResults: results, searching: false, searchError: null });
    } catch (error) {
      if (sequence !== searchSequence) return;
      const detail = reportError('Library search failed', error);
      console.warn('Failed to search library', error);
      set({
        searchResults: EMPTY_LIBRARY_SEARCH,
        searching: false,
        searchError: detail || 'Search failed',
      });
    }
  },

  clearSearch: () => {
    searchSequence += 1;
    set({
      searchQuery: '',
      searchResults: EMPTY_LIBRARY_SEARCH,
      searching: false,
      searchError: null,
    });
  },

  openSearchBook: (book) => {
    const existing = get().books.find((entry) => entry.id === book.id);
    if (existing && !existing.exists) {
      const detail = `File not found for "${book.title}". Locate the file to open it.`;
      useReaderStore.getState().showError('Could not open book', detail);
      set({ error: detail });
      return;
    }
    set({
      view: 'reader',
      pendingOpenPath: book.filePath,
      pendingAnnotationId: null,
    });
  },

  openAnnotationResult: (result) => {
    const book = get().books.find((entry) => entry.id === result.bookId);
    if (!book) {
      const detail = 'The book for this annotation is no longer in the library.';
      useReaderStore.getState().showError('Could not open annotation', detail);
      set({ error: detail });
      return;
    }
    if (!book.exists) {
      const detail = `File not found for "${book.title}". Locate the file to open this annotation.`;
      useReaderStore.getState().showError('Could not open annotation', detail);
      set({ error: detail });
      return;
    }
    set({
      view: 'reader',
      pendingOpenPath: book.filePath,
      pendingAnnotationId: result.id,
    });
  },

  consumePendingAnnotation: () => set({ pendingAnnotationId: null }),

  focusLibrarySearch: () =>
    set((state) => ({
      view: 'library',
      focusSearchNonce: state.focusSearchNonce + 1,
    })),
}));
