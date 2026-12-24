import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Minimal window surface used for fullscreen control. Injectable so the
 * controller can be unit-tested without a Tauri runtime.
 */
export interface FullscreenWindow {
  isFullscreen(): Promise<boolean>;
  setFullscreen(fullscreen: boolean): Promise<void>;
  onResized(handler: () => void): Promise<() => void>;
}

export interface FullscreenController {
  isFullscreen(): Promise<boolean>;
  setFullscreen(fullscreen: boolean): Promise<boolean>;
  subscribe(listener: (fullscreen: boolean) => void): Promise<() => void>;
}

/** Wraps the current Tauri window with the methods Lume needs. */
export function createTauriFullscreenWindow(): FullscreenWindow {
  const win = getCurrentWindow();
  return {
    isFullscreen: () => win.isFullscreen(),
    setFullscreen: (fullscreen) => win.setFullscreen(fullscreen),
    onResized: (handler) => win.onResized(() => handler()),
  };
}

/**
 * Creates a controller that applies fullscreen changes and reports the actual
 * window state. Window resizes (including OS-initiated fullscreen changes) are
 * observed through a short debounce and forwarded to `subscribe` listeners.
 */
export function createFullscreenController(
  win: FullscreenWindow,
  resizeDebounceMs = 80,
): FullscreenController {
  return {
    async isFullscreen() {
      return win.isFullscreen();
    },
    async setFullscreen(fullscreen) {
      await win.setFullscreen(fullscreen);
      return win.isFullscreen();
    },
    async subscribe(listener) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let disposed = false;
      const unlisten = await win.onResized(() => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          if (disposed) return;
          void win
            .isFullscreen()
            .then((fullscreen) => {
              if (!disposed) listener(fullscreen);
            })
            .catch(() => {
              // A failed status refresh is not fatal; the next change retries.
            });
        }, resizeDebounceMs);
      });
      return () => {
        disposed = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        unlisten();
      };
    },
  };
}

/**
 * Defers creating the Tauri window wrapper until fullscreen is actually used,
 * so importing the store is safe in non-Tauri environments (unit tests).
 */
export function createLazyFullscreenController(
  createWindow: () => FullscreenWindow = createTauriFullscreenWindow,
): FullscreenController {
  let controller: FullscreenController | null = null;
  const get = () => (controller ??= createFullscreenController(createWindow()));
  return {
    isFullscreen: () => get().isFullscreen(),
    setFullscreen: (fullscreen) => get().setFullscreen(fullscreen),
    subscribe: (listener) => get().subscribe(listener),
  };
}
