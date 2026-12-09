import { create } from 'zustand';
import type { TocItem } from '../vendor/foliate-js/view.js';

export type ReaderStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ErrorToast {
  id: number;
  title: string;
  detail: string;
}

export interface ReaderState {
  status: ReaderStatus;
  bookPath: string | null;
  bookName: string | null;
  toc: TocItem[];
  currentIndex: number;
  tocLabel: string | null;
  progress: number;
  errorToast: ErrorToast | null;
  tocOpen: boolean;
  settingsOpen: boolean;

  beginOpen: (path: string, name: string) => void;
  succeedOpen: (args: { path: string; name: string; toc: TocItem[] }) => void;
  failOpen: (detail: string) => void;
  showError: (title: string, detail: string) => void;
  dismissToast: () => void;
  setLocation: (info: { index: number; fraction: number; tocLabel: string | null }) => void;
  setTocOpen: (open: boolean) => void;
  toggleToc: () => void;
  setSettingsOpen: (open: boolean) => void;
  toggleSettings: () => void;
  reset: () => void;
}

const initialState = {
  status: 'idle' as ReaderStatus,
  bookPath: null,
  bookName: null,
  toc: [] as TocItem[],
  currentIndex: 0,
  tocLabel: null,
  progress: 0,
  errorToast: null as ErrorToast | null,
  tocOpen: false,
  settingsOpen: false,
};

let toastCounter = 0;

export const useReaderStore = create<ReaderState>((set) => ({
  ...initialState,
  beginOpen: (path, name) =>
    set({
      status: 'loading',
      bookPath: path,
      bookName: name,
      toc: [],
      currentIndex: 0,
      tocLabel: null,
      progress: 0,
      errorToast: null,
      tocOpen: false,
    }),
  succeedOpen: ({ path, name, toc }) =>
    set({
      status: 'ready',
      bookPath: path,
      bookName: name,
      toc,
      errorToast: null,
    }),
  failOpen: (detail) =>
    set({
      status: 'error',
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
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),
  reset: () => set({ ...initialState }),
}));
