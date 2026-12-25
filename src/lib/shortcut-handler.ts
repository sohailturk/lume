import { useChromeStore } from '../stores/chrome';
import { useLibraryStore } from '../stores/library';
import { useReaderStore } from '../stores/reader';
import { isEditableElement } from './navigation';
import { resolveShortcut } from './shortcuts';

/**
 * True when the event target or its document's active element consumes text
 * input. Works across the EPUB iframe realm via duck typing.
 */
export function isShortcutEditable(target: EventTarget | null): boolean {
  const element =
    target && typeof (target as Element).tagName === 'string'
      ? (target as Element)
      : null;
  if (isEditableElement(element)) return true;
  const active = element?.ownerDocument?.activeElement ?? null;
  return isEditableElement(active);
}

/**
 * Handles an application keyboard shortcut from the top window or an EPUB
 * chapter document. Returns true when the event was handled (and prevented).
 */
export function handleShortcutKeyEvent(event: KeyboardEvent): boolean {
  const action = resolveShortcut(event, isShortcutEditable(event.target));
  if (!action) return false;

  if (action === 'escape') {
    const reader = useReaderStore.getState();
    if (reader.settingsOpen) {
      event.preventDefault();
      reader.setSettingsOpen(false);
      return true;
    }
    if (reader.searchOpen) {
      event.preventDefault();
      reader.setSearchOpen(false);
      return true;
    }
    if (reader.annotationsOpen) {
      event.preventDefault();
      reader.setAnnotationsOpen(false);
      return true;
    }
    if (reader.tocOpen) {
      event.preventDefault();
      reader.setTocOpen(false);
      return true;
    }
    const chrome = useChromeStore.getState();
    if (chrome.fullscreen) {
      event.preventDefault();
      void chrome.setFullscreen(false);
      return true;
    }
    return false;
  }

  if (action === 'fullscreen') {
    event.preventDefault();
    void useChromeStore.getState().toggleFullscreen();
    return true;
  }

  if (action === 'open') {
    event.preventDefault();
    void useLibraryStore.getState().pickAndOpen();
    return true;
  }

  if (action === 'library') {
    event.preventDefault();
    useLibraryStore.getState().setView('library');
    useLibraryStore.getState().focusLibrarySearch();
    return true;
  }

  // Ctrl+F opens in-book search only when a book is ready in the reader.
  if (useLibraryStore.getState().view !== 'reader') return false;
  const reader = useReaderStore.getState();
  if (reader.status !== 'ready') return false;
  event.preventDefault();
  reader.openSearch();
  return true;
}
