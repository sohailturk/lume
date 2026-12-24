import { useEffect, useLayoutEffect } from 'react';
import Library from './components/Library';
import Reader from './components/Reader';
import { handleShortcutKeyEvent } from './lib/shortcut-handler';
import { useChromeStore } from './stores/chrome';
import { useLibraryStore } from './stores/library';
import { usePreferencesStore } from './stores/preferences';

export default function App() {
  const view = useLibraryStore((state) => state.view);
  const theme = usePreferencesStore((state) => state.theme);

  // Hydrate preferences (migrating Stage 2 localStorage values once) and load
  // the library on startup.
  useEffect(() => {
    void usePreferencesStore.getState().hydrate();
    void useLibraryStore.getState().loadBooks();
    void useChromeStore.getState().initFullscreen();
  }, []);

  // The debug/test bridge dispatches this event after validating a path; the
  // picker path uses the same store action. Both import and open the book.
  useEffect(() => {
    const onOpenRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: unknown }>).detail;
      if (detail && typeof detail.path === 'string' && detail.path.length > 0) {
        useLibraryStore.getState().requestOpenPath(detail.path);
      }
    };
    window.addEventListener('lume:open-file', onOpenRequest);
    return () => window.removeEventListener('lume:open-file', onOpenRequest);
  }, []);

  // Register application shortcuts explicitly on the WebView document. Capture
  // phase lets us preventDefault before WebView defaults for Ctrl+F/O/L.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      handleShortcutKeyEvent(event);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return view === 'reader' ? <Reader /> : <Library />;
}
