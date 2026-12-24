import { create } from 'zustand';
import {
  createLazyFullscreenController,
  type FullscreenController,
} from '../lib/fullscreen';
import { useReaderStore } from './reader';

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type ChromeErrorReporter = (title: string, detail: string) => void;

function reportChromeError(title: string, error: unknown): void {
  useReaderStore.getState().showError(title, errorDetail(error) || 'Unknown error');
}

export interface ChromeState {
  fullscreen: boolean;
  fullscreenPending: boolean;
  topBarHidden: boolean;
  initFullscreen: () => Promise<void>;
  setFullscreen: (fullscreen: boolean) => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  setTopBarHidden: (hidden: boolean) => void;
  toggleTopBar: () => void;
}

export function createChromeStore(
  controller: FullscreenController,
  onError?: ChromeErrorReporter,
) {
  let initPromise: Promise<void> | null = null;
  let subscribed = false;

  return create<ChromeState>((set, get) => ({
    fullscreen: false,
    fullscreenPending: false,
    topBarHidden: false,
    initFullscreen: async () => {
      if (!initPromise) {
        initPromise = (async () => {
          try {
            const fullscreen = await controller.isFullscreen();
            set({ fullscreen });
          } catch (error) {
            console.warn('Failed to read fullscreen state', error);
            onError?.('Could not read fullscreen state', errorDetail(error) || 'Unknown error');
          }
          if (!subscribed) {
            subscribed = true;
            try {
              await controller.subscribe((fullscreen) => set({ fullscreen }));
            } catch (error) {
              subscribed = false;
              console.warn('Failed to watch fullscreen state', error);
            }
          }
        })();
      }
      await initPromise;
    },
    setFullscreen: async (value) => {
      if (get().fullscreenPending) return;
      set({ fullscreenPending: true });
      try {
        const fullscreen = await controller.setFullscreen(value);
        set({ fullscreen });
      } catch (error) {
        onError?.('Could not change fullscreen', errorDetail(error) || 'Unknown error');
      } finally {
        set({ fullscreenPending: false });
      }
    },
    toggleFullscreen: async () => {
      await get().setFullscreen(!get().fullscreen);
    },
    setTopBarHidden: (hidden) => set({ topBarHidden: hidden }),
    toggleTopBar: () => set((state) => ({ topBarHidden: !state.topBarHidden })),
  }));
}

export const useChromeStore = createChromeStore(
  createLazyFullscreenController(),
  reportChromeError,
);
