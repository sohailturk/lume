import { create } from 'zustand';
import type { BookFormat } from '../types';
import type { TocItem } from '../vendor/foliate-js/view.js';

export type ReaderStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ErrorToast {
  id: number;
  title: string;
  detail: string;
}

export interface ReaderState {
  status: ReaderStatus;
  format: BookFormat | null;
  bookPath: string | null;
  bookName: string | null;
  toc: TocItem[];
  currentIndex: number;
  tocLabel: string | null;
  progress: number;
  errorToast: ErrorToast | null;
  tocOpen: boolean;
  annotationsOpen: boolean;
  settingsOpen: boolean;
  searchOpen: boolean;
  searchFocusNonce: number;

  beginOpen: (path: string, name: string, format: BookFormat) => void;
  succeedOpen: (args: { path: string; name: string; toc: TocItem[]; format: BookFormat }) => void;
  failOpen: (detail: string) => void;
  showError: (title: string, detail: string) => void;
  dismissToast: () => void;
  setLocation: (info: { index: number; fraction: number; tocLabel: string | null }) => void;
  setTocOpen: (open: boolean) => void;
  toggleToc: () => void;
  setAnnotationsOpen: (open: boolean) => void;
  toggleAnnotations: () => void;
  setSettingsOpen: (open: boolean) => void;
  toggleSettings: () => void;
  setSearchOpen: (open: boolean) => void;
  openSearch: () => void;
  toggleSearch: () => void;
  reset: () => void;
}

const initialState = {
  status: 'idle' as ReaderStatus,
  format: null as BookFormat | null,
  bookPath: null,
  bookName: null,
  toc: [] as TocItem[],
  currentIndex: 0,
  tocLabel: null,
  progress: 0,
  errorToast: null as ErrorToast | null,
  tocOpen: false,
  annotationsOpen: false,
  settingsOpen: false,
  searchOpen: false,
  searchFocusNonce: 0,
};

let toastCounter = 0;

export const useReaderStore = create<ReaderState>((set) => ({
  ...initialState,
  beginOpen: (path, name, format) =>
    set({
      status: 'loading',
      format,
      bookPath: path,
      bookName: name,
      toc: [],
      currentIndex: 0,
      tocLabel: null,
      progress: 0,
      errorToast: null,
      tocOpen: false,
      annotationsOpen: false,
      settingsOpen: false,
      searchOpen: false,
    }),
  succeedOpen: ({ path, name, toc, format }) =>
    set({
      status: 'ready',
      format,
      bookPath: path,
      bookName: name,
      toc,
      errorToast: null,
    }),
  failOpen: (detail) =>
    set({
      status: 'error',
      format: null,
      toc: [],
      bookPath: null,
      errorToast: {
        id: (toastCounter += 1),
        title: 'Could not open book',
        detail,
      },
      tocOpen: false,
    }),
  showError: (title, detail) =>
    set({
      errorToast: {
        id: (toastCounter += 1),
        title,
        detail,
      },
    }),
  dismissToast: () => set({ errorToast: null }),
  setLocation: ({ index, fraction, tocLabel }) =>
    set({
      currentIndex: index,
      progress: Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0,
      tocLabel,
    }),
  setTocOpen: (open) => set({ tocOpen: open }),
  toggleToc: () => set((state) => ({ tocOpen: !state.tocOpen })),
  setAnnotationsOpen: (open) => set({ annotationsOpen: open }),
  toggleAnnotations: () => set((state) => ({ annotationsOpen: !state.annotationsOpen })),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),
  setSearchOpen: (open) =>
    set((state) => ({
      searchOpen: open,
      searchFocusNonce: open ? state.searchFocusNonce + 1 : state.searchFocusNonce,
    })),
  openSearch: () =>
    set((state) => ({
      searchOpen: true,
      searchFocusNonce: state.searchFocusNonce + 1,
    })),
  toggleSearch: () =>
    set((state) => ({
      searchOpen: !state.searchOpen,
      searchFocusNonce: !state.searchOpen
        ? state.searchFocusNonce + 1
        : state.searchFocusNonce,
    })),
  reset: () => set({ ...initialState }),
}));
