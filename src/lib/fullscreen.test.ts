import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFullscreenController,
  createLazyFullscreenController,
  type FullscreenController,
  type FullscreenWindow,
} from './fullscreen';

function fakeWindow(initial = false) {
  const state = { fullscreen: initial };
  let resizeHandler: (() => void) | null = null;
  const unlisten = vi.fn();
  const win: FullscreenWindow = {
    isFullscreen: vi.fn(async () => state.fullscreen),
    setFullscreen: vi.fn(async (fullscreen: boolean) => {
      state.fullscreen = fullscreen;
    }),
    onResized: vi.fn(async (handler: () => void) => {
      resizeHandler = handler;
      return unlisten;
    }),
  };
  return {
    win,
    state,
    unlisten,
    triggerResize: () => resizeHandler?.(),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('fullscreen controller', () => {
  it('reads and applies the real window fullscreen state', async () => {
    const { win, state } = fakeWindow(false);
    const controller = createFullscreenController(win);

    expect(await controller.isFullscreen()).toBe(false);
    expect(await controller.setFullscreen(true)).toBe(true);
    expect(state.fullscreen).toBe(true);
    expect(win.setFullscreen).toHaveBeenCalledWith(true);
    expect(await controller.setFullscreen(false)).toBe(false);
    expect(state.fullscreen).toBe(false);
  });

  it('reports resize-driven fullscreen changes and stops after unsubscribe', async () => {
    vi.useFakeTimers();
    const { win, state, unlisten, triggerResize } = fakeWindow(false);
    const controller = createFullscreenController(win, 50);
    const listener = vi.fn();

    const unsubscribe = await controller.subscribe(listener);
    expect(win.onResized).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    state.fullscreen = true;
    triggerResize();
    await vi.advanceTimersByTimeAsync(49);
    expect(listener).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(listener).toHaveBeenCalledWith(true);

    unsubscribe();
    expect(unlisten).toHaveBeenCalledTimes(1);
    triggerResize();
    await vi.advanceTimersByTimeAsync(50);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('creates the Tauri window wrapper lazily on first use', async () => {
    const created = fakeWindow(true);
    const createWindow = vi.fn(() => created.win);
    const controller: FullscreenController = createLazyFullscreenController(createWindow);
    expect(createWindow).not.toHaveBeenCalled();
    expect(await controller.isFullscreen()).toBe(true);
    expect(createWindow).toHaveBeenCalledTimes(1);
  });

  it('requests the Tauri fullscreen permission in the default capability', () => {
    const capability = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, '../../src-tauri/capabilities/default.json'), 'utf8'),
    ) as { permissions: string[] };
    expect(capability.permissions).toContain('core:window:allow-set-fullscreen');
    expect(capability.permissions).toContain('core:default');
  });
});
