import { useCallback, useEffect, useRef } from 'react';
import { makeBook } from '../vendor/foliate-js/view.js';
import type { FoliateBook, View as FoliateView } from '../vendor/foliate-js/view.js';
import { pickEpubFile } from '../lib/file-picker';
import {
  fileNameFromPath,
  isEditableElement,
  resolveArrowAction,
} from '../lib/navigation';
import { formatOpenErrorDetail } from '../lib/open-error';
import { createEpubFileFromPath } from '../lib/reader-file';
import { usePreferencesStore } from '../stores/preferences';
import { useReaderStore } from '../stores/reader';
import { ErrorToast } from './ErrorToast';
import { TocDrawer } from './TocDrawer';

const secondaryButton =
  'rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-slate-100 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40';
const primaryButton =
  'rounded-md bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50';

export default function Reader() {
  const status = useReaderStore((state) => state.status);
  const bookName = useReaderStore((state) => state.bookName);
  const toc = useReaderStore((state) => state.toc);
  const tocLabel = useReaderStore((state) => state.tocLabel);
  const progress = useReaderStore((state) => state.progress);
  const tocOpen = useReaderStore((state) => state.tocOpen);
  const errorToast = useReaderStore((state) => state.errorToast);
  const readingMode = usePreferencesStore((state) => state.readingMode);

  const viewportRef = useRef<HTMLElement | null>(null);
  const viewHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const bookRef = useRef<FoliateBook | null>(null);
  const openTokenRef = useRef(0);
  // foliate-paginator ignores next()/prev()/goTo() while a page turn is still
  // finishing (#locked). Serialize navigation requests so rapid key presses,
  // button clicks and TOC jumps are never dropped.
  const navigationQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const queueNavigation = useCallback(
    (view: FoliateView, action: (target: FoliateView) => Promise<unknown>): Promise<unknown> => {
      const run = navigationQueueRef.current
        .catch(() => undefined)
        .then(() => (viewRef.current === view ? action(view) : undefined));
      navigationQueueRef.current = run.catch((error) => {
        console.warn('Navigation failed', error);
      });
      return run;
    },
    [],
  );

  const focusViewport = useCallback(() => {
    viewportRef.current?.focus({ preventScroll: true });
  }, []);

  const disposeView = useCallback(() => {
    const view = viewRef.current;
    viewRef.current = null;
    const book = bookRef.current;
    bookRef.current = null;
    if (view) {
      try {
        view.close();
      } catch (error) {
        console.warn('Failed to close foliate view', error);
      }
      view.remove();
    }
    if (book) {
      try {
        book.destroy?.();
      } catch (error) {
        console.warn('Failed to destroy foliate book', error);
      }
    }
  }, []);

  const goNext = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    void queueNavigation(view, (target) => target.next());
  }, [queueNavigation]);

  const goPrev = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    void queueNavigation(view, (target) => target.prev());
  }, [queueNavigation]);

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    // Events from the EPUB iframe belong to another realm, so duck-type instead
    // of using `instanceof Element`.
    const rawTarget = event.target as Element | null;
    const target = rawTarget && typeof rawTarget.tagName === 'string' ? rawTarget : null;
    const activeElement = target?.ownerDocument?.activeElement ?? null;
    const editable = isEditableElement(target) || isEditableElement(activeElement);
    const action = resolveArrowAction(event.key, {
      editable,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    });
    if (!action || !viewRef.current) return;
    event.preventDefault();
    if (action === 'next') goNext();
    else goPrev();
  }, [goNext, goPrev]);

  const openBookPath = useCallback(
    async (path: string) => {
      const token = (openTokenRef.current += 1);
      const name = fileNameFromPath(path);
      disposeView();
      useReaderStore.getState().beginOpen(path, name);

      try {
        const preferences = usePreferencesStore.getState();
        if (!preferences.hydrated) await preferences.hydrate();

        const file = await createEpubFileFromPath(path);
        const book = await makeBook(file);
        if (token !== openTokenRef.current) {
          book.destroy?.();
          return;
        }

        const host = viewHostRef.current;
        if (!host) throw new Error('Reader viewport is not available');

        const view = document.createElement('foliate-view');
        host.append(view);
        viewRef.current = view;
        bookRef.current = book;

        view.addEventListener('load', (event) => {
          const { doc } = event.detail;
          doc.addEventListener('keydown', handleKeyDown);
        });
        view.addEventListener('relocate', (event) => {
          const detail = event.detail;
          useReaderStore.getState().setLocation({
            index: detail.section?.current ?? 0,
            fraction: detail.fraction ?? 0,
            tocLabel: detail.tocItem?.label ?? null,
          });
        });
        view.addEventListener('external-link', (event) => {
          // Never open external windows from EPUB content in Stage 1.
          event.preventDefault();
        });

        await view.open(book);
        if (token !== openTokenRef.current) {
          disposeView();
          return;
        }

        const mode = usePreferencesStore.getState().readingMode;
        view.renderer.setAttribute('flow', mode === 'scroll' ? 'scrolled' : 'paginated');

        // foliate-js's View.init() destructures its options argument, so pass {}.
        await view.init({});
        if (token !== openTokenRef.current) {
          disposeView();
          return;
        }

        useReaderStore.getState().succeedOpen({ path, name, toc: book.toc ?? [] });
        focusViewport();
      } catch (error) {
        if (token !== openTokenRef.current) return;
        disposeView();
        console.warn('Failed to open book', error);
        useReaderStore.getState().failOpen(formatOpenErrorDetail(name, error));
      }
    },
    [disposeView, focusViewport, handleKeyDown],
  );

  const handleOpenClick = useCallback(async () => {
    try {
      const path = await pickEpubFile();
      if (path) await openBookPath(path);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      useReaderStore
        .getState()
        .showError('Could not open file picker', detail || 'Unknown error');
    }
  }, [openBookPath]);

  const handleToggleToc = useCallback(() => {
    useReaderStore.getState().toggleToc();
  }, []);

  const handleTocSelect = useCallback(
    (href: string) => {
      const view = viewRef.current;
      useReaderStore.getState().setTocOpen(false);
      if (!view) return;
      void queueNavigation(view, (target) => target.goTo(href)).finally(() => focusViewport());
    },
    [focusViewport, queueNavigation],
  );

  const handleToggleMode = useCallback(() => {
    const preferences = usePreferencesStore.getState();
    const next = preferences.readingMode === 'paginated' ? 'scroll' : 'paginated';
    preferences.setPreference('readingMode', next);
    viewRef.current?.renderer?.setAttribute(
      'flow',
      next === 'scroll' ? 'scrolled' : 'paginated',
    );
    focusViewport();
  }, [focusViewport]);

  const handlePrevClick = useCallback(() => {
    goPrev();
    focusViewport();
  }, [focusViewport, goPrev]);

  const handleNextClick = useCallback(() => {
    goNext();
    focusViewport();
  }, [focusViewport, goNext]);

  // Hydrate persisted preferences on startup.
  useEffect(() => {
    void usePreferencesStore.getState().hydrate();
  }, []);

  // Tear down any open foliate view when the reader unmounts.
  useEffect(() => {
    return () => {
      openTokenRef.current += 1;
      disposeView();
    };
  }, [disposeView]);

  // Debug/test bridge dispatches this event after validating a path.
  useEffect(() => {
    const onOpenRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: unknown }>).detail;
      if (detail && typeof detail.path === 'string' && detail.path.length > 0) {
        void openBookPath(detail.path);
      }
    };
    window.addEventListener('lume:open-file', onOpenRequest);
    return () => window.removeEventListener('lume:open-file', onOpenRequest);
  }, [openBookPath]);

  // Apply paginated/scrolled mode changes to the current renderer once it exists.
  useEffect(() => {
    const view = viewRef.current;
    if (!view?.renderer) return;
    view.renderer.setAttribute('flow', readingMode === 'scroll' ? 'scrolled' : 'paginated');
  }, [readingMode, status]);

  const ready = status === 'ready';
  const modeLabel = readingMode === 'paginated' ? 'Paginated' : 'Scrolled';

  return (
    <main className="flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/80 px-3 py-2">
        <span className="mr-1 text-xs font-semibold tracking-[0.2em] text-sky-400 uppercase">
          Lume
        </span>
        <span
          data-testid="book-name"
          title={bookName ?? undefined}
          className="mr-2 max-w-[220px] truncate text-sm text-slate-300"
        >
          {bookName ?? 'No book open'}
        </span>

        <button
          type="button"
          data-testid="toc-toggle-button"
          aria-expanded={tocOpen}
          aria-controls="toc-drawer"
          disabled={!ready}
          onClick={handleToggleToc}
          className={secondaryButton}
        >
          Contents
        </button>

        <span className="mx-1 h-5 w-px bg-slate-800" aria-hidden="true" />

        <button
          type="button"
          data-testid="prev-page-button"
          aria-label="Previous page"
          disabled={!ready}
          onClick={handlePrevClick}
          className={secondaryButton}
        >
          ‹ Prev
        </button>
        <button
          type="button"
          data-testid="next-page-button"
          aria-label="Next page"
          disabled={!ready}
          onClick={handleNextClick}
          className={secondaryButton}
        >
          Next ›
        </button>
        <button
          type="button"
          data-testid="mode-toggle-button"
          data-mode={readingMode}
          aria-pressed={readingMode === 'scroll'}
          title="Switch between paginated and scrolled reading"
          disabled={!ready}
          onClick={handleToggleMode}
          className={secondaryButton}
        >
          Mode: {modeLabel}
        </button>

        <div className="ml-auto flex items-center gap-3">
          <span data-testid="reader-progress" className="text-xs text-slate-400">
            {Math.round(progress * 100)}%
          </span>
          <button
            type="button"
            data-testid="open-epub-button"
            onClick={() => {
              void handleOpenClick();
            }}
            className={primaryButton}
          >
            Open EPUB
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {tocOpen && ready && (
          <TocDrawer
            toc={toc}
            activeLabel={tocLabel}
            onSelect={handleTocSelect}
            onClose={() => useReaderStore.getState().setTocOpen(false)}
          />
        )}

        <section
          ref={viewportRef}
          data-testid="reader-viewport"
          aria-label="Reader viewport"
          tabIndex={0}
          onKeyDown={(event) => handleKeyDown(event.nativeEvent)}
          className="relative min-w-0 flex-1 overflow-hidden bg-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-inset"
        >
          <div ref={viewHostRef} data-testid="reader-host" className="absolute inset-0" />

          {(status === 'idle' || status === 'error') && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl shadow-black/40">
                <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-sky-400 uppercase">
                  Lume
                </p>
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  {status === 'error'
                    ? 'Book could not be opened'
                    : 'Open an EPUB to start reading'}
                </h1>
                <p className="mt-2 text-sm text-slate-400">
                  {status === 'error'
                    ? 'Try another file. Only DRM-free EPUB books are supported.'
                    : 'Pick an .epub file from your computer. Page turning, a table of contents, and reading modes are ready when you are.'}
                </p>
                <button
                  type="button"
                  data-testid="empty-open-button"
                  onClick={() => {
                    void handleOpenClick();
                  }}
                  className={`${primaryButton} mt-5`}
                >
                  Open EPUB
                </button>
              </div>
            </div>
          )}

          {status === 'loading' && (
            <div
              role="status"
              data-testid="loading-indicator"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/90 text-sm text-slate-200"
            >
              <span
                aria-hidden="true"
                className="h-8 w-8 animate-spin rounded-full border-2 border-slate-700 border-t-sky-400"
              />
              <span>Opening {bookName ?? 'book'}…</span>
            </div>
          )}
        </section>
      </div>

      {errorToast && (
        <ErrorToast
          toast={errorToast}
          onDismiss={() => useReaderStore.getState().dismissToast()}
        />
      )}
    </main>
  );
}
