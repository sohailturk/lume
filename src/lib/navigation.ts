import type { BookFormat } from '../types';

export type ArrowAction = 'prev' | 'next';

export interface ArrowKeyState {
  editable: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** True for elements that consume arrow keys themselves (text editing targets). */
export function isEditableElement(element: Element | null | undefined): boolean {
  if (!element) return false;
  const tag = element.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (element as HTMLElement).isContentEditable === true;
}

/**
 * Maps Left/Right arrow keys to page navigation. Returns null when the key is
 * not a navigation key, a modifier is held, or an editable element has focus.
 */
export function resolveArrowAction(key: string, state: ArrowKeyState): ArrowAction | null {
  if (state.editable) return null;
  if (state.altKey || state.ctrlKey || state.metaKey) return null;
  if (key === 'ArrowLeft') return 'prev';
  if (key === 'ArrowRight') return 'next';
  return null;
}

export function fileNameFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

/** Markdown files open in the Markdown surface; everything else is EPUB. */
export function bookFormatFromPath(filePath: string): BookFormat {
  return /\.md$/i.test(filePath) ? 'md' : 'epub';
}
