import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { pickBookFile } from '../lib/file-picker';
import { relinkBookPath, type LibraryBook } from '../lib/library';
import type { ReadingProgress } from '../types';

export type LibraryView = 'library' | 'reader';

export interface LibraryState {
  view: LibraryView;
  books: LibraryBook[];
  progressByBookId: Record<string, number>;
  loaded: boolean;
  error: string | null;
  pendingOpenPath: string | null;
  /** Injectable picker so tests can locate files without a native dialog. */
  picker: () => Promise<string | null>;

  loadBooks: () => Promise<void>;
  pickAndOpen: () => Promise<void>;
  requestOpenPath: (path: string) => void;
  consumePendingOpen: () => void;
  openBook: (book: LibraryBook) => void;
  setView: (view: LibraryView) => void;
  deleteBook: (id: string) => Promise<void>;
  locateBook: (id: string) => Promise<LibraryBook | null>;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  view: 'library',
  books: [],
  progressByBookId: {},
  loaded: false,
  error: null,
  pendingOpenPath: null,
  picker: pickBookFile,

  loadBooks: async () => {
    try {
      const books = await invoke<LibraryBook[]>('list_books');
      const progressEntries = await Promise.all(
        books.map(async (book) => {
          try {
            const progress = await invoke<ReadingProgress | null>('get_progress', {
              bookId: book.id,
            });
            return [book.id, progress?.scrollPercent ?? 0] as const;
          } catch {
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
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn('Failed to load library', error);
      set({ loaded: true, error: detail });
    }
  },

  pickAndOpen: async () => {
    const path = await get().picker();
    if (path) get().requestOpenPath(path);
  },

  requestOpenPath: (path) => set({ view: 'reader', pendingOpenPath: path }),
  consumePendingOpen: () => set({ pendingOpenPath: null }),

  openBook: (book) => {
    if (!book.exists) return;
    set({ view: 'reader', pendingOpenPath: book.filePath });
  },

  setView: (view) => set({ view }),

  deleteBook: async (id) => {
    try {
      await invoke('delete_book', { id });
    } catch (error) {
      console.warn('Failed to delete book', error);
      set({ error: error instanceof Error ? error.message : String(error) });
    }
    await get().loadBooks();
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
      set({ error: error instanceof Error ? error.message : String(error) });
      await get().loadBooks();
      return null;
    }
  },
}));
