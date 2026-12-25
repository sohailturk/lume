import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}));

import {
  handleShortcutKeyEvent,
  isShortcutEditable,
} from './shortcut-handler';
import { useChromeStore } from '../stores/chrome';
import { useLibraryStore } from '../stores/library';
import { useReaderStore } from '../stores/reader';

function fakeKeyEvent(
  key: string,
  options: {
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    target?: unknown;
  } = {},
) {
  const preventDefault = vi.fn();
  return {
    key,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    altKey: options.altKey ?? false,
    shiftKey: options.shiftKey ?? false,
    target: options.target ?? null,
    preventDefault,
  };
}

function send(
  key: string,
  options: Parameters<typeof fakeKeyEvent>[1] = {},
) {
  const event = fakeKeyEvent(key, options);
  const handled = handleShortcutKeyEvent(event as unknown as KeyboardEvent);
  return { handled, event };
}

describe('application keyboard shortcuts', () => {
  beforeEach(() => {
    useReaderStore.getState().reset();
    useLibraryStore.setState({
      view: 'library',
      pendingOpenPath: null,
      pendingAnnotationId: null,
      error: null,
      searchQuery: '',
      searching: false,
      searchError: null,
      focusSearchNonce: 0,
      picker: async () => null,
    });
  });

  it('Ctrl+F opens in-book search only when the reader is ready', () => {
    useLibraryStore.setState({ view: 'reader' });
    useReaderStore.setState({ status: 'loading' });
    const loading = send('f', { ctrlKey: true });
    expect(loading.handled).toBe(false);
    expect(loading.event.preventDefault).not.toHaveBeenCalled();
    expect(useReaderStore.getState().searchOpen).toBe(false);

    useReaderStore.setState({ status: 'ready' });
    const ready = send('f', { ctrlKey: true });
    expect(ready.handled).toBe(true);
    expect(ready.event.preventDefault).toHaveBeenCalledTimes(1);
    expect(useReaderStore.getState().searchOpen).toBe(true);
    expect(useReaderStore.getState().searchFocusNonce).toBe(1);
  });

  it('Ctrl+L switches to the library and focuses its search field', () => {
    useLibraryStore.setState({ view: 'reader' });
    useReaderStore.setState({ status: 'ready' });
    const { handled, event } = send('l', { ctrlKey: true });
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(useLibraryStore.getState().view).toBe('library');
    expect(useLibraryStore.getState().focusSearchNonce).toBe(1);
  });

  it('Ctrl+O opens the file picker and routes the picked path to the reader', async () => {
    const picker = vi.fn(async () => 'C:/books/sample-code.epub');
    useLibraryStore.setState({ picker });
    const { handled, event } = send('o', { ctrlKey: true });
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(picker).toHaveBeenCalledTimes(1);
    expect(useLibraryStore.getState().view).toBe('reader');
    expect(useLibraryStore.getState().pendingOpenPath).toBe(
      'C:/books/sample-code.epub',
    );
  });

  it('Escape closes the settings, search, annotations and TOC panels', () => {
    for (const key of [
      'settingsOpen',
      'searchOpen',
      'annotationsOpen',
      'tocOpen',
    ] as const) {
      useReaderStore.getState().reset();
      useReaderStore.setState({ [key]: true } as never);
      const { handled, event } = send('Escape');
      expect(handled, key).toBe(true);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(useReaderStore.getState()[key], key).toBe(false);
    }

    const noop = send('Escape');
    expect(noop.handled).toBe(false);
    expect(noop.event.preventDefault).not.toHaveBeenCalled();
  });

  it('F11 toggles fullscreen and Escape exits fullscreen when no panel is open', () => {
    const originalToggle = useChromeStore.getState().toggleFullscreen;
    const originalSet = useChromeStore.getState().setFullscreen;
    const toggle = vi.fn(async () => {});
    const setFullscreen = vi.fn(async () => {});
    try {
      useChromeStore.setState({ fullscreen: false, toggleFullscreen: toggle });
      const f11 = send('F11');
      expect(f11.handled).toBe(true);
      expect(f11.event.preventDefault).toHaveBeenCalledTimes(1);
      expect(toggle).toHaveBeenCalledTimes(1);

      useChromeStore.setState({ fullscreen: true, setFullscreen });
      const escape = send('Escape');
      expect(escape.handled).toBe(true);
      expect(escape.event.preventDefault).toHaveBeenCalledTimes(1);
      expect(setFullscreen).toHaveBeenCalledWith(false);
    } finally {
      useChromeStore.setState({
        fullscreen: false,
        toggleFullscreen: originalToggle,
        setFullscreen: originalSet,
      });
    }
  });

  it('does not fire any shortcut while an input, textarea, select or contenteditable is focused', async () => {
    const picker = vi.fn(async () => 'C:/books/sample-code.epub');
    useLibraryStore.setState({ view: 'reader', picker });
    useReaderStore.setState({
      status: 'ready',
      tocOpen: true,
      annotationsOpen: true,
      searchOpen: false,
      settingsOpen: true,
    });

    for (const target of [
      { tagName: 'INPUT', isContentEditable: false },
      { tagName: 'TEXTAREA', isContentEditable: false },
      { tagName: 'SELECT', isContentEditable: false },
      { tagName: 'DIV', isContentEditable: true },
    ]) {
      for (const [key, options] of [
        ['o', { ctrlKey: true }],
        ['f', { ctrlKey: true }],
        ['l', { ctrlKey: true }],
        ['Escape', {}],
        ['F11', {}],
      ] as const) {
        const { handled, event } = send(key, { ...options, target });
        expect(handled, `${target.tagName} ${key}`).toBe(false);
        expect(event.preventDefault).not.toHaveBeenCalled();
      }
    }
    await Promise.resolve();
    expect(picker).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().view).toBe('reader');
    expect(useReaderStore.getState().settingsOpen).toBe(true);
    expect(useReaderStore.getState().tocOpen).toBe(true);
    expect(useReaderStore.getState().annotationsOpen).toBe(true);
    expect(useReaderStore.getState().searchOpen).toBe(false);
  });

  it('detects editable targets across iframe document boundaries', () => {
    const editableInput = { tagName: 'INPUT', isContentEditable: false };
    const activeInput = { tagName: 'INPUT', isContentEditable: false };
    const doc = { activeElement: activeInput };
    const target = {
      tagName: 'BODY',
      isContentEditable: false,
      ownerDocument: doc,
    };
    expect(isShortcutEditable(editableInput as unknown as EventTarget)).toBe(true);
    expect(isShortcutEditable(target as unknown as EventTarget)).toBe(true);

    const editableBody = {
      tagName: 'BODY',
      isContentEditable: false,
      ownerDocument: { activeElement: { tagName: 'BUTTON', isContentEditable: false } },
    };
    expect(isShortcutEditable(editableBody as unknown as EventTarget)).toBe(false);
    expect(isShortcutEditable(null)).toBe(false);
  });
});
