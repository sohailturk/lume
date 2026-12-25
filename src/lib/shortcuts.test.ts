import { describe, expect, it } from 'vitest';
import { resolveShortcut, type ShortcutKeyLike } from './shortcuts';

function key(
  value: string,
  extra: Partial<ShortcutKeyLike> = {},
): ShortcutKeyLike {
  return { key: value, ctrlKey: false, metaKey: false, altKey: false, ...extra };
}

describe('keyboard shortcut resolution', () => {
  it('maps Ctrl+O, Ctrl+F, Ctrl+L and Escape when not editing', () => {
    expect(resolveShortcut(key('o', { ctrlKey: true }), false)).toBe('open');
    expect(resolveShortcut(key('O', { ctrlKey: true }), false)).toBe('open');
    expect(resolveShortcut(key('f', { ctrlKey: true }), false)).toBe('search');
    expect(resolveShortcut(key('F', { ctrlKey: true }), false)).toBe('search');
    expect(resolveShortcut(key('l', { ctrlKey: true }), false)).toBe('library');
    expect(resolveShortcut(key('L', { ctrlKey: true }), false)).toBe('library');
    expect(resolveShortcut(key('Escape'), false)).toBe('escape');
    expect(resolveShortcut(key('F11'), false)).toBe('fullscreen');
  });

  it('supports Cmd on macOS-style events', () => {
    expect(resolveShortcut(key('o', { metaKey: true }), false)).toBe('open');
    expect(resolveShortcut(key('f', { metaKey: true }), false)).toBe('search');
    expect(resolveShortcut(key('l', { metaKey: true }), false)).toBe('library');
  });

  it('never fires while typing in an editable element', () => {
    expect(resolveShortcut(key('o', { ctrlKey: true }), true)).toBeNull();
    expect(resolveShortcut(key('f', { ctrlKey: true }), true)).toBeNull();
    expect(resolveShortcut(key('l', { ctrlKey: true }), true)).toBeNull();
    expect(resolveShortcut(key('Escape'), true)).toBeNull();
    expect(resolveShortcut(key('F11'), true)).toBeNull();
  });

  it('ignores unrelated keys and modified combinations', () => {
    expect(resolveShortcut(key('s', { ctrlKey: true }), false)).toBeNull();
    expect(resolveShortcut(key('f'), false)).toBeNull();
    expect(resolveShortcut(key('Escape', { ctrlKey: true }), false)).toBeNull();
    expect(resolveShortcut(key('Escape', { shiftKey: true }), false)).toBeNull();
    expect(resolveShortcut(key('F11', { ctrlKey: true }), false)).toBeNull();
    expect(resolveShortcut(key('F11', { altKey: true }), false)).toBeNull();
    expect(resolveShortcut(key('F11', { shiftKey: true }), false)).toBeNull();
    expect(
      resolveShortcut(key('f', { ctrlKey: true, shiftKey: true }), false),
    ).toBeNull();
    expect(
      resolveShortcut(key('f', { ctrlKey: true, altKey: true }), false),
    ).toBeNull();
  });
});
