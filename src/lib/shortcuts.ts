export type ShortcutAction = 'open' | 'search' | 'library' | 'escape' | 'fullscreen' | null;

export interface ShortcutKeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
}

/**
 * Maps Ctrl/Cmd+O (open), Ctrl/Cmd+F (in-book search), Ctrl/Cmd+L (library)
 * and Escape (close drawer/panel). Returns null while an editable element is
 * focused so typing in inputs never triggers shortcuts.
 */
export function resolveShortcut(
  event: ShortcutKeyLike,
  editable: boolean,
): ShortcutAction {
  if (editable || event.altKey) return null;
  const modifier = event.ctrlKey || event.metaKey;
  if (event.key === 'F11') {
    return modifier || event.shiftKey ? null : 'fullscreen';
  }
  if (event.key === 'Escape') {
    return modifier || event.shiftKey ? null : 'escape';
  }
  if (!modifier || event.shiftKey) return null;
  switch (event.key.toLowerCase()) {
    case 'o':
      return 'open';
    case 'f':
      return 'search';
    case 'l':
      return 'library';
    default:
      return null;
  }
}
