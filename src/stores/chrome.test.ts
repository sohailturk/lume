import { describe, expect, it, vi } from 'vitest';
import type { FullscreenController } from '../lib/fullscreen';
import { createChromeStore } from './chrome';

function fakeController(initial = false) {
  const state = { fullscreen: initial };
  let listener: ((fullscreen: boolean) => void) | null = null;
  const unsubscribe = vi.fn();
  const controller: FullscreenController = {
    isFullscreen: vi.fn(async () => state.fullscreen),
    setFullscreen: vi.fn(async (fullscreen: boolean) => {
      state.fullscreen = fullscreen;
      return fullscreen;
    }),
    subscribe: vi.fn(async (next: (fullscreen: boolean) => void) => {
      listener = next;
      return unsubscribe;
    }),
  };
  return {
    controller,
    state,
    unsubscribe,
    emit: (fullscreen: boolean) => {
      state.fullscreen = fullscreen;
      listener?.(fullscreen);
    },
  };
}

describe('chrome store', () => {
  it('initializes fullscreen state, subscribes to changes, and only initializes once', async () => {
    const fake = fakeController(true);
    const store = createChromeStore(fake.controller);
    expect(store.getState().fullscreen).toBe(false);

    await store.getState().initFullscreen();
    expect(store.getState().fullscreen).toBe(true);
    expect(fake.controller.subscribe).toHaveBeenCalledTimes(1);

    fake.emit(false);
    expect(store.getState().fullscreen).toBe(false);

    await store.getState().initFullscreen();
    expect(fake.controller.isFullscreen).toHaveBeenCalledTimes(1);
    expect(fake.controller.subscribe).toHaveBeenCalledTimes(1);
  });

  it('toggles fullscreen through the controller and guards pending calls', async () => {
    const fake = fakeController(false);
    let release!: (fullscreen: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    let blocked = true;
    fake.controller.setFullscreen = vi.fn(async (fullscreen: boolean) => {
      fake.state.fullscreen = fullscreen;
      if (blocked) {
        blocked = false;
        return gate;
      }
      return fullscreen;
    });
    const store = createChromeStore(fake.controller);

    const first = store.getState().setFullscreen(true);
    expect(store.getState().fullscreenPending).toBe(true);
    const second = store.getState().setFullscreen(false);
    expect(fake.controller.setFullscreen).toHaveBeenCalledTimes(1);
    release(true);
    await Promise.all([first, second]);
    expect(store.getState().fullscreen).toBe(true);
    expect(store.getState().fullscreenPending).toBe(false);

    await store.getState().toggleFullscreen();
    expect(store.getState().fullscreen).toBe(false);
  });

  it('reports fullscreen failures as toasts without changing state', async () => {
    const fake = fakeController(false);
    fake.controller.setFullscreen = vi.fn(async () => {
      throw new Error('window locked');
    });
    const onError = vi.fn();
    const store = createChromeStore(fake.controller, onError);

    await store.getState().setFullscreen(true);
    expect(onError).toHaveBeenCalledWith('Could not change fullscreen', 'window locked');
    expect(store.getState().fullscreen).toBe(false);
    expect(store.getState().fullscreenPending).toBe(false);
  });

  it('toggles and sets top bar visibility', () => {
    const fake = fakeController();
    const store = createChromeStore(fake.controller);
    expect(store.getState().topBarHidden).toBe(false);
    store.getState().toggleTopBar();
    expect(store.getState().topBarHidden).toBe(true);
    store.getState().setTopBarHidden(false);
    expect(store.getState().topBarHidden).toBe(false);
  });
});
