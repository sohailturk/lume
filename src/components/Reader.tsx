import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { makeBook } from '../vendor/foliate-js/view.js';
import type {
  FoliateBook,
  FoliateRenderer,
  TocItem,
  View as FoliateView,
} from '../vendor/foliate-js/view.js';
import { Overlayer } from '../vendor/foliate-js/overlayer.js';
import { enhanceCodeBlocks } from '../lib/code-blocks';
import { HighlightCache } from '../lib/highlight-cache';
import { pickBookFile } from '../lib/file-picker';
import { invoke } from '@tauri-apps/api/core';
import { registerBookInLibrary, type RegisterBookArgs } from '../lib/library-import';
import { metaText, type LibraryBook } from '../lib/library';
import {
  createDebouncedProgressSaver,
  makeProgress,
  type DebouncedProgressSaver,
} from '../lib/progress';
import {
  annotationColorHex,
  cfiSortKey,
  type AnnotationColor,
  type SelectionDraft,
} from '../lib/annotations';
import {
  buildExportGroups,
  formatAnnotationsMarkdown,
  suggestExportFileName,
  type ExportGroup,
  type LocatedAnnotation,
} from '../lib/export';
import { pickExportPath, writeExportFile } from '../lib/export-file';
import { AnnotationsDrawer } from './AnnotationsDrawer';
import { SearchPanel } from './SearchPanel';
import { searchEpubBook } from '../lib/epub-search';
import { handleShortcutKeyEvent } from '../lib/shortcut-handler';
import type { InBookSearchResult } from '../lib/search';
import { useAnnotationsStore } from '../stores/annotations';
import { useChromeStore } from '../stores/chrome';
import { useLibraryStore } from '../stores/library';
import type { Annotation, ReadingProgress } from '../types';
import { createMarkdownImageResolver } from '../lib/markdown-images';
import {
  headingsToToc,
  renderMarkdown,
  type MarkdownHeading,
} from '../lib/markdown-pipeline';
import {
  bookFormatFromPath,
  fileNameFromPath,
  isEditableElement,
  resolveArrowAction,
} from '../lib/navigation';
import { formatOpenErrorDetail } from '../lib/open-error';
import {
  createBookFileFromPath,
  readMarkdownTextFromPath,
  readPlainTextFromPath,
} from '../lib/reader-file';
import {
  isSurfaceFormat,
  supportsAnnotations,
  supportsReflow,
  supportsTextSearch,
  supportsToc,
} from '../lib/formats';
import { shikiHighlighter } from '../lib/shiki';
import {
  applyReaderStyle,
  applyTheme,
  applyTypography,
} from '../styles/reader-theme';
import { usePreferencesStore } from '../stores/preferences';
import { useReaderStore } from '../stores/reader';
import { Button } from './Button';
import { ErrorToast } from './ErrorToast';
import { HighlightToolbar } from './HighlightToolbar';
import { Icon, LumeMark } from './Icon';
import { ReaderSettings } from './ReaderSettings';
import {
  ReaderSurface,
  type MarkdownLocation,
  type MarkdownSurfaceHandle,
} from './ReaderSurface';
import { TocDrawer } from './TocDrawer';
import {
  FullscreenButton,
  HideTopBarButton,
  ShowTopBarButton,
} from './WindowControls';

type RenderableRenderer = FoliateRenderer & { render?: () => void };

// Local font/module asset URLs are relative; make them absolute so they also
// resolve inside blob: chapter iframes.
const resolveAssetUrl = (url: string): string => new URL(url, window.location.href).href;

async function saveBookToLibrary(args: RegisterBookArgs): Promise<LibraryBook | null> {
  try {
    const book = await registerBookInLibrary({
      ...args,
      onCoverError: (error) => {
        useReaderStore
          .getState()
          .showError(
            'Could not save book cover',
            error instanceof Error ? error.message : String(error),
          );
      },
    });
    await useLibraryStore.getState().loadBooks();
    return book;
  } catch (error) {
    console.warn('Failed to save book in library', error);
    const detail = error instanceof Error ? error.message : String(error);
    useReaderStore.getState().showError('Could not save book to library', detail);
    return null;
  }
}

async function loadProgress(bookId: string): Promise<ReadingProgress | null> {
  try {
    return await invoke<ReadingProgress | null>('get_progress', { bookId });
  } catch (error) {
    console.warn('Failed to load reading progress', error);
    useReaderStore
      .getState()
      .showError(
        'Could not load reading progress',
        error instanceof Error ? error.message : String(error),
      );
    return null;
  }
}

function renderRenderer(view: FoliateView | null): void {
  const renderer = view?.renderer as RenderableRenderer | undefined;
  try {
    renderer?.render?.();
  } catch (error) {
    console.warn('Failed to re-render foliate view', error);
    useReaderStore
      .getState()
      .showError(
        'Could not update the book view',
        error instanceof Error ? error.message : String(error),
      );
  }
}

function navigationErrorTitle(action: 'next' | 'prev' | 'chapter'): string {
  if (action === 'next') return 'Could not turn to the next page';
  if (action === 'prev') return 'Could not turn to the previous page';
  return 'Could not jump to chapter';
}

export default function Reader() {
  const status = useReaderStore((state) => state.status);
  const bookName = useReaderStore((state) => state.bookName);
  const toc = useReaderStore((state) => state.toc);
  const tocLabel = useReaderStore((state) => state.tocLabel);
  const progress = useReaderStore((state) => state.progress);
  const tocOpen = useReaderStore((state) => state.tocOpen);
  const annotationsOpen = useReaderStore((state) => state.annotationsOpen);
  const format = useReaderStore((state) => state.format);
  const settingsOpen = useReaderStore((state) => state.settingsOpen);
  const searchOpen = useReaderStore((state) => state.searchOpen);
  const searchFocusNonce = useReaderStore((state) => state.searchFocusNonce);
  const errorToast = useReaderStore((state) => state.errorToast);
  const topBarHidden = useChromeStore((state) => state.topBarHidden);
  const pendingOpenPath = useLibraryStore((state) => state.pendingOpenPath);
  const pendingAnnotationId = useLibraryStore((state) => state.pendingAnnotationId);
  const hydrated = usePreferencesStore((state) => state.hydrated);
  const readingMode = usePreferencesStore((state) => state.readingMode);
  const theme = usePreferencesStore((state) => state.theme);
  const fontFamily = usePreferencesStore((state) => state.fontFamily);
  const fontSize = usePreferencesStore((state) => state.fontSize);
  const lineHeight = usePreferencesStore((state) => state.lineHeight);
  const maxWidth = usePreferencesStore((state) => state.maxWidth);

  const annotations = useAnnotationsStore((state) => state.annotations);
  const ready = status === 'ready';
  const canSearch = supportsTextSearch(format);
  const canAnnotate = supportsAnnotations(format);
  const canToc = supportsToc(format);
  const canReflow = supportsReflow(format);
  const [markdownDoc, setMarkdownDoc] = useState<{
    html: string;
    headings: MarkdownHeading[];
    progress: ReadingProgress | null;
    plainText?: string | null;
  } | null>(null);
  const [markdownResolved, setMarkdownResolved] = useState<Record<string, boolean>>({});
  const [selectionDraft, setSelectionDraftState] = useState<SelectionDraft | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<InBookSearchResult[]>([]);
  const [searchSearching, setSearchSearching] = useState(false);
  const [searchScanned, setSearchScanned] = useState(0);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRequestRef = useRef(0);
  const exportingRef = useRef(false);
  const exportStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionDraftRef = useRef<SelectionDraft | null>(null);
  const selectionHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renderedEpubAnnotationsRef = useRef<Map<string, Annotation>>(new Map());
  const viewportRef = useRef<HTMLElement | null>(null);
  const viewHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const bookRef = useRef<FoliateBook | null>(null);
  const markdownRef = useRef<MarkdownSurfaceHandle | null>(null);
  const bookIdRef = useRef<string | null>(null);
  // EPUB restore runs after code enhancement so CFIs that point inside a
  // highlighted code block resolve against the same DOM they were saved from.
  const pendingRestoreRef = useRef<{
    cfi: string;
    percent: number;
    attemptedIndex: number | null;
  } | null>(null);
  const progressSaverRef = useRef<DebouncedProgressSaver<ReadingProgress>>(
    createDebouncedProgressSaver<ReadingProgress>(
      async (progress) => {
        await invoke('save_progress', { progress });
      },
      undefined,
      (error) => {
        useReaderStore
          .getState()
          .showError(
            'Could not save reading progress',
            error instanceof Error ? error.message : String(error),
          );
      },
    ),
  );
  const cacheRef = useRef<HighlightCache>(new HighlightCache());
  const openTokenRef = useRef(0);
  // Set only after the current openBookPath attempt succeeds; avoids treating a
  // stale 'ready' status from a previous book as ready for pending jumps.
  const bookReadyRef = useRef(false);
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

  const setSelectionDraft = useCallback((draft: SelectionDraft | null) => {
    selectionDraftRef.current = draft;
    setSelectionDraftState(draft);
  }, []);

  const clearSelectionHideTimer = useCallback(() => {
    if (selectionHideTimerRef.current !== null) {
      clearTimeout(selectionHideTimerRef.current);
      selectionHideTimerRef.current = null;
    }
  }, []);

  const scheduleHideSelection = useCallback(() => {
    clearSelectionHideTimer();
    selectionHideTimerRef.current = setTimeout(() => {
      selectionHideTimerRef.current = null;
      const active = document.activeElement as Element | null;
      if (
        active &&
        typeof active.closest === 'function' &&
        active.closest('[data-testid="highlight-toolbar"]')
      ) {
        return;
      }
      setSelectionDraft(null);
    }, 180);
  }, [clearSelectionHideTimer, setSelectionDraft]);

  const handleSelection = useCallback(
    (draft: SelectionDraft | null) => {
      if (!draft) {
        scheduleHideSelection();
        return;
      }
      clearSelectionHideTimer();
      const previous = selectionDraftRef.current;
      if (previous && previous.anchor === draft.anchor && previous.text === draft.text) return;
      setSelectionDraft(draft);
    },
    [clearSelectionHideTimer, scheduleHideSelection, setSelectionDraft],
  );

  const captureEpubSelection = useCallback(
    (doc: Document, index: number) => {
      const view = viewRef.current;
      if (!view) return;
      let selection: Selection | null = null;
      try {
        selection = doc.getSelection();
      } catch {
        return;
      }
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        handleSelection(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const text = range.toString().trim();
      if (!text) {
        handleSelection(null);
        return;
      }
      let cfi = '';
      try {
        cfi = view.getCFI(index, range);
      } catch (error) {
        console.warn('Could not build CFI for selection', error);
        useReaderStore
          .getState()
          .showError(
            'Could not create highlight',
            error instanceof Error ? error.message : String(error),
          );
      }
      if (!cfi || !cfi.startsWith('epubcfi(')) {
        handleSelection(null);
        return;
      }
      const frameRect =
        doc.defaultView?.frameElement?.getBoundingClientRect?.() ??
        viewHostRef.current?.getBoundingClientRect() ??
        null;
      let selectionRect = range.getBoundingClientRect();
      if (!selectionRect || (selectionRect.width === 0 && selectionRect.height === 0)) {
        selectionRect = range.getClientRects()[0] ?? selectionRect;
      }
      if (!selectionRect) return;
      const offsetLeft = frameRect?.left ?? 0;
      const offsetTop = frameRect?.top ?? 0;
      handleSelection({
        text,
        anchor: cfi,
        rect: {
          left: selectionRect.left + offsetLeft,
          top: selectionRect.top + offsetTop,
          right: selectionRect.right + offsetLeft,
          bottom: selectionRect.bottom + offsetTop,
        },
      });
    },
    [handleSelection],
  );

  const syncEpubAnnotations = useCallback((view: FoliateView, reset = false) => {
    if (viewRef.current !== view) return;
    if (!supportsAnnotations(useReaderStore.getState().format)) return;
    const current = useAnnotationsStore.getState().annotations;
    const rendered = renderedEpubAnnotationsRef.current;
    const wanted = new Map(current.map((annotation) => [annotation.id, annotation]));
    const remove = (annotation: Annotation) => {
      rendered.delete(annotation.id);
      void Promise.resolve()
        .then(() => view.deleteAnnotation({ value: annotation.anchor, id: annotation.id }))
        .catch((error) => {
          console.warn('Could not remove annotation from overlay', error);
          useReaderStore
            .getState()
            .showError(
              'Could not update highlight',
              error instanceof Error ? error.message : String(error),
            );
        });
    };
    if (reset) {
      for (const annotation of Array.from(rendered.values())) remove(annotation);
    } else {
      for (const annotation of Array.from(rendered.values())) {
        const next = wanted.get(annotation.id);
        if (!next || next.anchor !== annotation.anchor || next.color !== annotation.color) {
          remove(annotation);
        }
      }
    }
    for (const annotation of current) {
      if (rendered.has(annotation.id)) continue;
      rendered.set(annotation.id, annotation);
      void Promise.resolve()
        .then(() =>
          view.addAnnotation({
            value: annotation.anchor,
            id: annotation.id,
            color: annotation.color,
          }),
        )
        .catch((error) => {
          console.warn('Could not draw annotation', error);
          useReaderStore
            .getState()
            .showError(
              'Could not draw highlight',
              error instanceof Error ? error.message : String(error),
            );
        });
    }
  }, []);

  const dismissSelection = useCallback(() => {
    clearSelectionHideTimer();
    setSelectionDraft(null);
    if (isSurfaceFormat(useReaderStore.getState().format)) {
      window.getSelection()?.removeAllRanges();
    } else {
      viewRef.current?.deselect();
    }
  }, [clearSelectionHideTimer, setSelectionDraft]);

  const handleCreateHighlight = useCallback(
    async (color: AnnotationColor, note: string) => {
      const draft = selectionDraftRef.current;
      if (!draft) return;
      const saved = await useAnnotationsStore.getState().create({
        anchor: draft.anchor,
        selectedText: draft.text,
        note: note.trim(),
        color,
      });
      if (saved) dismissSelection();
    },
    [dismissSelection],
  );

  const handleUpdateAnnotation = useCallback(
    async (id: string, changes: { note?: string; color?: string }) =>
      useAnnotationsStore.getState().update(id, changes),
    [],
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => useAnnotationsStore.getState().remove(id),
    [],
  );

  const handleJumpAnnotation = useCallback(
    (annotation: Annotation) => {
      if (isSurfaceFormat(useReaderStore.getState().format)) {
        const jumped = markdownRef.current?.scrollToAnnotation(annotation.id) ?? false;
        if (!jumped) {
          useReaderStore
            .getState()
            .showError(
              'Could not jump to highlight',
              'The highlighted location is unavailable in this document.',
            );
          return;
        }
        focusViewport();
        return;
      }
      const view = viewRef.current;
      if (!view) return;
      void queueNavigation(view, async (target) => {
        const resolved = target.resolveNavigation(annotation.anchor);
        if (!resolved || typeof resolved.index !== 'number' || resolved.index < 0) {
          throw new Error('The highlighted location is unavailable in this book.');
        }
        await target.showAnnotation({ value: annotation.anchor, id: annotation.id });
      })
        .then(() => focusViewport())
        .catch((error) => {
          useReaderStore
            .getState()
            .showError(
              'Could not jump to highlight',
              error instanceof Error ? error.message : String(error),
            );
        });
    },
    [focusViewport, queueNavigation],
  );

  const handleSearchSelect = useCallback(
    (result: InBookSearchResult) => {
      setActiveSearchId(result.id);
      if (isSurfaceFormat(useReaderStore.getState().format)) {
        if (typeof result.start !== 'number' || typeof result.end !== 'number') return;
        const jumped = markdownRef.current?.scrollToTextMatch(result.start, result.end) ?? false;
        if (!jumped) {
          useReaderStore
            .getState()
            .showError('Could not jump to search result', 'The match is no longer in the document.');
          return;
        }
        focusViewport();
        return;
      }
      const view = viewRef.current;
      const cfi = result.cfi;
      if (!view || !cfi) {
        useReaderStore
          .getState()
          .showError('Could not jump to search result', 'The book is not ready.');
        return;
      }
      void queueNavigation(view, async (target) => {
        const resolved = target.resolveNavigation(cfi);
        if (!resolved || typeof resolved.index !== 'number' || resolved.index < 0) {
          throw new Error('The search result location is unavailable in this book.');
        }
        await target.goTo(cfi);
      })
        .then(() => focusViewport())
        .catch((error) => {
          useReaderStore
            .getState()
            .showError(
              'Could not jump to search result',
              error instanceof Error ? error.message : String(error),
            );
        });
    },
    [focusViewport, queueNavigation],
  );

  const isAnnotationUnavailable = useCallback(
    (annotation: Annotation) => {
      if (!supportsAnnotations(format)) return true;
      if (isSurfaceFormat(format)) return markdownResolved[annotation.id] === false;
      const view = viewRef.current;
      if (!view) return false;
      try {
        const resolved = view.resolveNavigation(annotation.anchor);
        return !resolved || typeof resolved.index !== 'number' || resolved.index < 0;
      } catch {
        return true;
      }
    },
    [format, markdownResolved],
  );

  const handleExportAnnotations = useCallback(async () => {
    if (exportingRef.current) return;
    const current = useAnnotationsStore.getState().annotations;
    const bookId = useAnnotationsStore.getState().bookId ?? bookIdRef.current;
    if (!bookId || current.length === 0) return;
    const libraryBook = useLibraryStore.getState().books.find((book) => book.id === bookId);
    const currentFormat = useReaderStore.getState().format;
    let title = libraryBook?.title?.trim() ?? '';
    let author = libraryBook?.author?.trim() ?? '';
    if (!title) {
      const metadata = (bookRef.current?.metadata ?? {}) as Record<string, unknown>;
      title =
        metaText(metadata.title) ||
        useReaderStore.getState().bookName ||
        'Book';
    }
    if (!author) {
      const metadata = (bookRef.current?.metadata ?? {}) as Record<string, unknown>;
      author = metaText(metadata.author);
    }

    let groups: ExportGroup[];
    if (isSurfaceFormat(currentFormat)) {
      const locations = markdownRef.current?.getAnnotationLocations() ?? {};
      const items: LocatedAnnotation[] = current.map((annotation, index) => {
        const location = locations[annotation.id];
        return {
          annotation,
          heading: location?.heading ?? title,
          groupKey: location?.groupKey ?? `annotation-${annotation.id}`,
          order: location?.order ?? [Number.MAX_SAFE_INTEGER, index],
        };
      });
      groups = buildExportGroups(items);
    } else {
      const view = viewRef.current;
      const epubBook = view?.book ?? bookRef.current;
      const tocByIndex = new Map<number, string>();
      const visitToc = (items: TocItem[] | undefined) => {
        for (const item of items ?? []) {
          if (item.href && epubBook?.resolveHref) {
            try {
              const resolved = epubBook.resolveHref(item.href);
              if (
                resolved &&
                typeof resolved.index === 'number' &&
                resolved.index >= 0 &&
                !tocByIndex.has(resolved.index)
              ) {
                tocByIndex.set(
                  resolved.index,
                  item.label?.trim() || `Chapter ${resolved.index + 1}`,
                );
              }
            } catch {
              // Ignore TOC hrefs that cannot be resolved.
            }
          }
          if (item.subitems) visitToc(item.subitems);
        }
      };
      visitToc(epubBook?.toc);
      const items: LocatedAnnotation[] = current.map((annotation, index) => {
        let spineIndex: number | null = null;
        try {
          const resolved =
            view?.resolveNavigation(annotation.anchor) ??
            epubBook?.resolveCFI?.(annotation.anchor);
          if (
            resolved &&
            typeof resolved.index === 'number' &&
            resolved.index >= 0
          ) {
            spineIndex = resolved.index;
          }
        } catch {
          // Fall through to the unavailable group.
        }
        const steps = cfiSortKey(annotation.anchor);
        if (spineIndex === null) {
          return {
            annotation,
            heading: 'Location unavailable',
            groupKey: 'unavailable',
            order: [Number.MAX_SAFE_INTEGER, index],
          };
        }
        return {
          annotation,
          heading: tocByIndex.get(spineIndex) ?? `Chapter ${spineIndex + 1}`,
          groupKey: `spine-${spineIndex}`,
          order: [spineIndex, ...steps],
        };
      });
      groups = buildExportGroups(items);
    }

    const markdown = formatAnnotationsMarkdown({ title, author, groups });
    exportingRef.current = true;
    setExporting(true);
    try {
      const path = await pickExportPath(suggestExportFileName(title));
      if (!path) return;
      await writeExportFile(path, markdown);
      setExportStatus(`Exported to ${fileNameFromPath(path)}`);
      if (exportStatusTimerRef.current !== null) clearTimeout(exportStatusTimerRef.current);
      exportStatusTimerRef.current = setTimeout(() => {
        exportStatusTimerRef.current = null;
        setExportStatus(null);
      }, 4000);
    } catch (error) {
      useReaderStore
        .getState()
        .showError(
          'Could not export highlights',
          error instanceof Error ? error.message : String(error),
        );
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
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
    if (isSurfaceFormat(useReaderStore.getState().format)) {
      markdownRef.current?.nextPage();
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    void queueNavigation(view, (target) => target.next()).catch((error) => {
      useReaderStore
        .getState()
        .showError(
          navigationErrorTitle('next'),
          error instanceof Error ? error.message : String(error),
        );
    });
  }, [queueNavigation]);

  const goPrev = useCallback(() => {
    if (isSurfaceFormat(useReaderStore.getState().format)) {
      markdownRef.current?.prevPage();
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    void queueNavigation(view, (target) => target.prev()).catch((error) => {
      useReaderStore
        .getState()
        .showError(
          navigationErrorTitle('prev'),
          error instanceof Error ? error.message : String(error),
        );
    });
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
    const canNavigate =
      viewRef.current !== null ||
      (isSurfaceFormat(useReaderStore.getState().format) && markdownRef.current !== null);
    if (!action || !canNavigate) return;
    event.preventDefault();
    if (action === 'next') goNext();
    else goPrev();
  }, [goNext, goPrev]);

  const saveProgress = useCallback(
    (values: {
      cfi?: string | null;
      anchor?: string | null;
      offset?: number | null;
      quote?: string | null;
      scrollPercent: number;
    }) => {
      const bookId = bookIdRef.current;
      if (!bookId) return;
      progressSaverRef.current.schedule(makeProgress({ bookId, ...values }));
    },
    [],
  );

  const handleMarkdownLocation = useCallback(
    (location: MarkdownLocation) => {
      useReaderStore.getState().setLocation(location);
      saveProgress({
        anchor: location.anchor,
        offset: location.offset,
        quote: location.quote,
        scrollPercent: location.fraction,
      });
    },
    [saveProgress],
  );

  const openBookPath = useCallback(
    async (path: string) => {
      const token = (openTokenRef.current += 1);
      bookReadyRef.current = false;
      const name = fileNameFromPath(path);
      const format = bookFormatFromPath(path);
      // Save any pending position for the book that is about to be replaced.
      await progressSaverRef.current.flush();
      bookIdRef.current = null;
      pendingRestoreRef.current = null;
      clearSelectionHideTimer();
      setSelectionDraft(null);
      if (exportStatusTimerRef.current !== null) {
        clearTimeout(exportStatusTimerRef.current);
        exportStatusTimerRef.current = null;
      }
      setExportStatus(null);
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      searchRequestRef.current += 1;
      setSearchQuery('');
      setSearchResults([]);
      setSearchSearching(false);
      setSearchScanned(0);
      setSearchTotal(0);
      setSearchError(null);
      setActiveSearchId(null);
      renderedEpubAnnotationsRef.current.clear();
      disposeView();
      markdownRef.current = null;
      setMarkdownDoc(null);
      setMarkdownResolved({});
      void useAnnotationsStore.getState().loadForBook(null);
      useReaderStore.getState().beginOpen(path, name, format);
      const cache = new HighlightCache();
      cacheRef.current = cache;

      try {
        const preferences = usePreferencesStore.getState();
        if (!preferences.hydrated) await preferences.hydrate();

        if (isSurfaceFormat(format)) {
          const source =
            format === 'txt'
              ? await readPlainTextFromPath(path)
              : await readMarkdownTextFromPath(path);
          if (token !== openTokenRef.current) return;
          const rendered =
            format === 'md'
              ? await renderMarkdown(source, {
                  resolveImageSrc: createMarkdownImageResolver(path),
                })
              : { html: '', headings: [] as MarkdownHeading[] };
          if (token !== openTokenRef.current) return;
          const savedBook = await saveBookToLibrary({
            path,
            format,
            markdownSource: source,
          });
          if (token !== openTokenRef.current) return;
          const savedProgress = savedBook ? await loadProgress(savedBook.id) : null;
          if (token !== openTokenRef.current) return;
          bookIdRef.current = savedBook?.id ?? null;
          await useAnnotationsStore.getState().loadForBook(savedBook?.id ?? null);
          if (token !== openTokenRef.current) return;
          setMarkdownDoc({
            html: rendered.html,
            headings: rendered.headings,
            progress: savedProgress,
            plainText: format === 'txt' ? source : null,
          });
          bookReadyRef.current = true;
          useReaderStore.getState().succeedOpen({
            path,
            name,
            toc: format === 'md' ? headingsToToc(rendered.headings) : [],
            format,
          });
          focusViewport();
          return;
        }

        const file = await createBookFileFromPath(path, format);
        const book = await makeBook(file);
        if (token !== openTokenRef.current) {
          book.destroy?.();
          return;
        }
        const savedBook = await saveBookToLibrary({ path, format, epubBook: book });
        if (token !== openTokenRef.current) {
          book.destroy?.();
          return;
        }
        const savedProgress = savedBook ? await loadProgress(savedBook.id) : null;
        if (token !== openTokenRef.current) {
          book.destroy?.();
          return;
        }
        bookIdRef.current = savedBook?.id ?? null;
        await useAnnotationsStore.getState().loadForBook(savedBook?.id ?? null);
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
        renderedEpubAnnotationsRef.current.clear();

        let initDone = false;
        const enhancedIndices = new Set<number>();
        const fixedLayout = format === 'cbz';
        const annotationsEnabled = supportsAnnotations(format);

        // Apply the saved CFI only after View.init() finished and the target
        // section was enhanced, so the CFI resolves against the same DOM it
        // was saved from (Shiki replaces <pre> nodes during enhancement).
        const maybeRestore = async (): Promise<void> => {
          const pending = pendingRestoreRef.current;
          if (!pending || !initDone) return;
          if (token !== openTokenRef.current || viewRef.current !== view) return;

          let resolved: { index: number; anchor?: unknown } | undefined;
          try {
            resolved = view.resolveNavigation(pending.cfi);
          } catch (error) {
            console.warn('Could not resolve saved CFI', error);
          }

          if (fixedLayout) {
            // Fixed-layout renderers expose at most the currently rendered
            // frames (without section indexes), so restore by page index.
            pendingRestoreRef.current = null;
            if (resolved && typeof resolved.index === 'number' && resolved.index > 0) {
              await view.goTo(resolved.index);
            } else if (!resolved && pending.percent > 0) {
              await view.goToFraction(pending.percent);
            }
            return;
          }

          if (!resolved || typeof resolved.index !== 'number' || resolved.index < 0) {
            pendingRestoreRef.current = null;
            if (pending.percent > 0) await view.goToFraction(pending.percent);
            return;
          }

          const contents = view.renderer.getContents?.() ?? [];
          const currentIndex = contents[0]?.index ?? 0;
          const currentDoc = contents[0]?.doc ?? null;

          if (resolved.index !== currentIndex || !currentDoc) {
            if (pending.attemptedIndex === resolved.index) return;
            pending.attemptedIndex = resolved.index;
            // Load the saved section first; its load event re-runs this step
            // once the section is enhanced.
            await view.goTo(resolved.index);
            return;
          }

          if (!enhancedIndices.has(currentIndex)) return;
          pendingRestoreRef.current = null;
          try {
            const anchor = resolved.anchor;
            const range =
              typeof anchor === 'function'
                ? (anchor as (document: Document) => unknown)(currentDoc)
                : anchor;
            if (range && typeof (range as Range).getClientRects === 'function') {
              await view.renderer.scrollToAnchor(range as Range);
              return;
            }
          } catch (error) {
            console.warn('Could not restore saved CFI', error);
          }
          if (pending.percent > 0) await view.goToFraction(pending.percent);
        };

        view.addEventListener('load', (event) => {
          const { doc, index } = event.detail;
          const onDocumentKeyDown = (keyEvent: KeyboardEvent) => {
            handleKeyDown(keyEvent);
            handleShortcutKeyEvent(keyEvent);
          };
          doc.addEventListener('keydown', onDocumentKeyDown);
          if (annotationsEnabled) {
            const onSelection = () => captureEpubSelection(doc, index);
            doc.addEventListener('selectionchange', onSelection);
            doc.addEventListener('mouseup', onSelection);
            doc.addEventListener('keyup', onSelection);
          }
          // Apply theme tokens and the reader stylesheet synchronously so the
          // chapter never flashes unstyled content.
          applyReaderStyle(doc, usePreferencesStore.getState(), resolveAssetUrl);
          void (fixedLayout
            ? Promise.resolve()
            : enhanceCodeBlocks(doc, shikiHighlighter, cache, index)
          )
            .then(async () => {
              // Wait for the bundled fonts so the paginator can re-measure.
              try {
                await doc.fonts?.ready;
              } catch {
                // fonts.ready is best-effort
              }
              if (token === openTokenRef.current && viewRef.current === view) {
                enhancedIndices.add(index);
                renderRenderer(view);
                // Re-anchor highlights after Shiki replaced code block DOM.
                if (annotationsEnabled) syncEpubAnnotations(view, true);
                await maybeRestore();
              }
            })
            .catch((error) => {
              console.warn('Failed to enhance code blocks', error);
              if (token === openTokenRef.current && viewRef.current === view) {
                useReaderStore
                  .getState()
                  .showError(
                    'Could not format code blocks',
                    error instanceof Error ? error.message : String(error),
                  );
              }
            });
        });
        view.addEventListener('draw-annotation', (event) => {
          const detail = event.detail;
          const color = annotationColorHex(String(detail.annotation?.color ?? 'yellow'));
          try {
            detail.draw(Overlayer.highlight, { color });
          } catch (error) {
            console.warn('Failed to draw annotation', error);
            useReaderStore
              .getState()
              .showError(
                'Could not draw highlight',
                error instanceof Error ? error.message : String(error),
              );
          }
        });
        view.addEventListener('create-overlay', () => {
          if (token !== openTokenRef.current || viewRef.current !== view) return;
          if (annotationsEnabled) syncEpubAnnotations(view, true);
        });
        view.addEventListener('relocate', (event) => {
          const detail = event.detail;
          useReaderStore.getState().setLocation({
            index: detail.section?.current ?? 0,
            fraction: detail.fraction ?? 0,
            tocLabel: detail.tocItem?.label ?? null,
          });
          if (detail.cfi) {
            saveProgress({ cfi: detail.cfi, scrollPercent: detail.fraction ?? 0 });
          }
        });
        view.addEventListener('external-link', (event) => {
          // Never open external windows from EPUB content.
          event.preventDefault();
        });

        await view.open(book);
        if (token !== openTokenRef.current) {
          disposeView();
          return;
        }

        const mode = usePreferencesStore.getState().readingMode;
        if (!fixedLayout) {
          view.renderer.setAttribute('flow', mode === 'scroll' ? 'scrolled' : 'paginated');
          view.renderer.setAttribute(
            'max-inline-size',
            `${usePreferencesStore.getState().maxWidth}px`,
          );
        }

        // Restore is applied after code enhancement (see maybeRestore).
        pendingRestoreRef.current = savedProgress?.cfi
          ? {
              cfi: savedProgress.cfi,
              percent: savedProgress.scrollPercent ?? 0,
              attemptedIndex: null,
            }
          : null;
        // foliate-js's View.init() destructures its options argument, so pass {}.
        await view.init({});
        if (token !== openTokenRef.current) {
          disposeView();
          return;
        }
        initDone = true;
        await maybeRestore();

        bookReadyRef.current = true;
        useReaderStore.getState().succeedOpen({
          path,
          name,
          toc: book.toc ?? [],
          format,
        });
        focusViewport();
      } catch (error) {
        if (token !== openTokenRef.current) return;
        disposeView();
        setMarkdownDoc(null);
        console.warn('Failed to open book', error);
        useReaderStore.getState().failOpen(formatOpenErrorDetail(name, error));
      }
    },
    [
      clearSelectionHideTimer,
      captureEpubSelection,
      disposeView,
      focusViewport,
      handleKeyDown,
      saveProgress,
      setSelectionDraft,
      syncEpubAnnotations,
    ],
  );

  const handleOpenClick = useCallback(async () => {
    try {
      const path = await pickBookFile();
      if (path) useLibraryStore.getState().requestOpenPath(path);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      useReaderStore
        .getState()
        .showError('Could not open file picker', detail || 'Unknown error');
    }
  }, []);

  const handleToggleToc = useCallback(() => {
    useReaderStore.getState().toggleToc();
  }, []);

  const handleToggleAnnotations = useCallback(() => {
    useReaderStore.getState().toggleAnnotations();
  }, []);

  const handleTocSelect = useCallback(
    (href: string) => {
      useReaderStore.getState().setTocOpen(false);
      if (isSurfaceFormat(useReaderStore.getState().format)) {
        const raw = href.startsWith('#') ? href.slice(1) : href;
        let id = raw;
        try {
          id = decodeURIComponent(raw);
        } catch {
          // Keep the raw fragment if it is not valid percent-encoding.
        }
        const jumped = markdownRef.current?.scrollToHeading(id) ?? false;
        if (!jumped) {
          useReaderStore
            .getState()
            .showError(
              navigationErrorTitle('chapter'),
              'The chapter location is unavailable in this document.',
            );
          return;
        }
        focusViewport();
        return;
      }
      const view = viewRef.current;
      if (!view) return;
      void queueNavigation(view, (target) => target.goTo(href))
        .then(() => focusViewport())
        .catch((error) => {
          focusViewport();
          useReaderStore
            .getState()
            .showError(
              navigationErrorTitle('chapter'),
              error instanceof Error ? error.message : String(error),
            );
        });
    },
    [focusViewport, queueNavigation],
  );

  const handleToggleMode = useCallback(() => {
    if (!supportsReflow(useReaderStore.getState().format)) return;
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

  // Tear down any open foliate view when the reader unmounts and save the
  // pending reading position.
  useEffect(() => {
    return () => {
      openTokenRef.current += 1;
      bookReadyRef.current = false;
      clearSelectionHideTimer();
      if (exportStatusTimerRef.current !== null) {
        clearTimeout(exportStatusTimerRef.current);
        exportStatusTimerRef.current = null;
      }
      void progressSaverRef.current.flush();
      disposeView();
    };
  }, [clearSelectionHideTimer, disposeView]);

  // Keep EPUB overlays in sync when highlights are created, recolored or deleted.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !supportsAnnotations(useReaderStore.getState().format)) return;
    syncEpubAnnotations(view);
  }, [annotations, status, syncEpubAnnotations]);

  // Opening a book is requested through the library store (picker, library
  // card click, or the debug/test bridge event).
  useEffect(() => {
    if (!pendingOpenPath) return;
    useLibraryStore.getState().consumePendingOpen();
    void openBookPath(pendingOpenPath);
  }, [pendingOpenPath, openBookPath]);

  // Jump to an annotation selected from Library search once the requested book
  // has actually opened (not merely when a stale 'ready' status is carried over
  // from a previously mounted reader).
  useEffect(() => {
    if (!pendingAnnotationId || pendingOpenPath || status !== 'ready') return;
    if (!bookReadyRef.current) return;
    const annotation = useAnnotationsStore
      .getState()
      .annotations.find((entry) => entry.id === pendingAnnotationId);
    if (!annotation) return;
    const surfaceReady = isSurfaceFormat(useReaderStore.getState().format)
      ? markdownRef.current !== null
      : viewRef.current !== null;
    if (!surfaceReady) return;
    useLibraryStore.getState().consumePendingAnnotation();
    handleJumpAnnotation(annotation);
  }, [pendingAnnotationId, pendingOpenPath, status, annotations, handleJumpAnnotation]);

  // In-book search: debounced, cancellable, incremental per EPUB section.
  useEffect(() => {
    if (!searchOpen) {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      setSearchSearching(false);
      return;
    }
    const trimmed = searchQuery.trim();
    if (!ready || !trimmed) {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      searchRequestRef.current += 1;
      setSearchResults([]);
      setSearchSearching(false);
      setSearchScanned(0);
      setSearchTotal(0);
      setSearchError(null);
      return;
    }

    const requestId = (searchRequestRef.current += 1);
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearchSearching(true);
    setSearchError(null);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = async () => {
      try {
        if (!supportsTextSearch(useReaderStore.getState().format)) {
          setSearchResults([]);
          setSearchSearching(false);
          return;
        }
        if (isSurfaceFormat(useReaderStore.getState().format)) {
          const matches = markdownRef.current?.searchText(trimmed) ?? [];
          if (requestId !== searchRequestRef.current || controller.signal.aborted) return;
          const label =
            useReaderStore.getState().format === 'md' ? 'Markdown' : 'Text';
          setSearchResults(
            matches.map((match, index) => ({
              id: `surface-${match.start}-${match.end}-${index}`,
              label,
              pre: match.excerpt.pre,
              match: match.excerpt.match,
              post: match.excerpt.post,
              start: match.start,
              end: match.end,
            })),
          );
          setSearchScanned(1);
          setSearchTotal(1);
          setSearchSearching(false);
          return;
        }
        const view = viewRef.current;
        const book = view?.book ?? bookRef.current;
        if (!view || !book) {
          throw new Error('No book is open for search.');
        }
        await searchEpubBook({
          view,
          book,
          query: trimmed,
          signal: controller.signal,
          onProgress: ({ results, scanned, total }) => {
            if (requestId !== searchRequestRef.current || controller.signal.aborted) return;
            setSearchResults(results);
            setSearchScanned(scanned);
            setSearchTotal(total);
          },
        });
        if (requestId !== searchRequestRef.current || controller.signal.aborted) return;
        setSearchSearching(false);
      } catch (error) {
        if (requestId !== searchRequestRef.current || controller.signal.aborted) return;
        const detail = error instanceof Error ? error.message : String(error);
        setSearchError(detail || 'Search failed');
        setSearchResults([]);
        setSearchSearching(false);
        useReaderStore
          .getState()
          .showError('Search failed', detail || 'Search failed');
      }
    };

    timer = setTimeout(() => {
      timer = null;
      void run();
    }, 120);

    return () => {
      if (timer !== null) clearTimeout(timer);
      controller.abort();
      if (searchAbortRef.current === controller) searchAbortRef.current = null;
    };
  }, [searchOpen, searchQuery, ready, format]);

  // Apply paginated/scrolled mode changes to the current renderer once it exists.
  useEffect(() => {
    const view = viewRef.current;
    if (!view?.renderer) return;
    if (view.isFixedLayout || !supportsReflow(useReaderStore.getState().format)) return;
    view.renderer.setAttribute('flow', readingMode === 'scroll' ? 'scrolled' : 'paginated');
  }, [readingMode, status]);

  // Theme switch: change data-theme only. Shiki is never re-run; its output
  // already carries both --shiki-light and --shiki-dark variables.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    const view = viewRef.current;
    const renderer = view?.renderer;
    if (!renderer) return;
    const contents = renderer.getContents?.() ?? [];
    for (const { doc } of contents) applyTheme(doc, theme);
    // Refresh the paginator's margin background from the new theme.
    if (contents.length > 0) renderRenderer(view);
  }, [theme]);

  // Typography and max width: update CSS variables live on the current chapter.
  useLayoutEffect(() => {
    const view = viewRef.current;
    const renderer = view?.renderer;
    if (!renderer) return;
    const contents = renderer.getContents?.() ?? [];
    for (const { doc } of contents) {
      applyTypography(doc, { fontFamily, fontSize, lineHeight });
    }
    if (view.isFixedLayout) return;
    const widthValue = `${maxWidth}px`;
    if (renderer.getAttribute('max-inline-size') !== widthValue) {
      renderer.setAttribute('max-inline-size', widthValue);
    } else if (contents.length > 0) {
      renderRenderer(view);
    }
  }, [fontFamily, fontSize, lineHeight, maxWidth, status]);

  const modeLabel = readingMode === 'paginated' ? 'Paginated' : 'Scrolled';

  return (
    <main
      data-theme={theme}
      data-preferences-hydrated={hydrated ? 'true' : 'false'}
      className="relative flex h-full flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--app-fg)]"
    >
      {!topBarHidden && (
      <header id="reader-topbar" data-testid="top-bar" className="lume-topbar lume-header">
        <div className="lume-header-row">
          <div className="lume-header-group lume-header-brand">
            <LumeMark size={26} />
            <span className="lume-wordmark">Lume</span>
          </div>

          <div className="lume-header-group">
            <Button
              data-testid="library-button"
              variant="ghost"
              icon="library"
              onClick={() => useLibraryStore.getState().setView('library')}
            >
              Library
            </Button>
          </div>

          <span className="lume-book-pill" title={bookName ?? undefined}>
            <Icon name="book" size={14} />
            <span
              data-testid="book-name"
              className="min-w-0 truncate text-sm font-medium text-[var(--app-fg)]"
            >
              {bookName ?? 'No book open'}
            </span>
          </span>

          <span className="lume-header-spacer" aria-hidden="true" />

          <div className="lume-header-group lume-header-actions">
            {exportStatus && (
              <span
                data-testid="export-status"
                role="status"
                className="lume-chip max-w-[200px] truncate"
                title={exportStatus}
              >
                {exportStatus}
              </span>
            )}
            <span data-testid="reader-progress" className="lume-chip font-semibold tabular-nums">
              {Math.round(progress * 100)}%
            </span>
            {canAnnotate && (
            <Button
              data-testid="export-annotations-button"
              disabled={!ready || annotations.length === 0 || exporting}
              title={
                annotations.length === 0
                  ? 'Add a highlight with a note to export'
                  : 'Export highlights and notes to Markdown'
              }
              icon="export"
              onClick={() => {
                void handleExportAnnotations();
              }}
            >
              {exporting ? 'Exporting…' : 'Export'}
            </Button>
            )}
            <FullscreenButton />
            <div className="relative">
              <Button
                data-testid="settings-toggle-button"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                active={settingsOpen}
                icon="settings"
                onClick={() => useReaderStore.getState().toggleSettings()}
              >
                Settings
              </Button>
              {settingsOpen && (
                <ReaderSettings onClose={() => useReaderStore.getState().setSettingsOpen(false)} />
              )}
            </div>
            <Button
              data-testid="open-book-button"
              variant="primary"
              icon="folder-open"
              onClick={() => {
                void handleOpenClick();
              }}
            >
              Open Book
            </Button>
            <HideTopBarButton controlsId="reader-topbar" />
          </div>
        </div>

        <div className="lume-header-toolbar">
          <div className="lume-header-group">
            {canToc && (
              <Button
                data-testid="toc-toggle-button"
                aria-expanded={tocOpen}
                aria-controls="toc-drawer"
                disabled={!ready}
                active={tocOpen}
                icon="contents"
                onClick={handleToggleToc}
              >
                Contents
              </Button>
            )}
            {canAnnotate && (
              <Button
                data-testid="annotations-toggle-button"
                aria-expanded={annotationsOpen}
                aria-controls="annotations-drawer"
                disabled={!ready}
                active={annotationsOpen}
                icon="annotations"
                onClick={handleToggleAnnotations}
              >
                Annotations
                {annotations.length > 0 && (
                  <span className="lume-badge" data-testid="annotations-count">
                    {annotations.length}
                  </span>
                )}
              </Button>
            )}
            {canSearch && (
              <Button
                data-testid="search-toggle-button"
                aria-expanded={searchOpen}
                aria-controls="search-panel"
                disabled={!ready}
                active={searchOpen}
                icon="search"
                onClick={() => useReaderStore.getState().toggleSearch()}
              >
                Search
              </Button>
            )}
          </div>

          <div className="lume-header-group">
            <Button
              data-testid="prev-page-button"
              aria-label="Previous page"
              title="Previous page (←)"
              disabled={!ready}
              icon="chevron-left"
              onClick={handlePrevClick}
            >
              Prev
            </Button>
            <Button
              data-testid="next-page-button"
              aria-label="Next page"
              title="Next page (→)"
              disabled={!ready}
              iconRight="chevron-right"
              onClick={handleNextClick}
            >
              Next
            </Button>
            {canReflow && (
              <Button
                data-testid="mode-toggle-button"
                data-mode={readingMode}
                aria-pressed={readingMode === 'scroll'}
                title="Switch between paginated and scrolled reading"
                disabled={!ready}
                active={readingMode === 'scroll'}
                icon={readingMode === 'scroll' ? 'scroll' : 'book-open'}
                onClick={handleToggleMode}
              >
                {modeLabel}
              </Button>
            )}
          </div>
        </div>
      </header>
      )}
      {topBarHidden && <ShowTopBarButton controlsId="reader-topbar" />}

      <div
        data-testid="annotation-resolution-map"
        data-resolved={JSON.stringify(markdownResolved)}
        hidden
      />
      <div className="relative flex min-h-0 flex-1">
        {tocOpen && ready && canToc && (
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
          className="relative min-w-0 flex-1 overflow-hidden bg-[var(--reader-bg)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-accent)] focus-visible:ring-inset"
        >
          <div ref={viewHostRef} data-testid="reader-host" className="absolute inset-0" />

          {status === 'ready' && markdownDoc && (
            <ReaderSurface
              ref={markdownRef}
              html={markdownDoc.html}
              plainText={markdownDoc.plainText ?? null}
              initialProgress={markdownDoc.progress}
              annotations={annotations}
              onLocation={handleMarkdownLocation}
              onSelection={handleSelection}
              onAnnotationsResolved={setMarkdownResolved}
            />
          )}

          {(status === 'idle' || status === 'error') && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-8 text-center shadow-2xl shadow-black/20">
                <div className="mb-4 flex justify-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-accent-soft)] text-[var(--app-accent-text)] shadow-sm">
                    <Icon name={status === 'error' ? 'alert' : 'book-open'} size={28} />
                  </span>
                </div>
                <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-[var(--app-accent-text)] uppercase">
                  Lume
                </p>
                <h1 className="text-2xl font-bold tracking-tight text-[var(--app-fg)]">
                  {status === 'error'
                    ? 'Book could not be opened'
                    : 'Open an EPUB, Markdown, or other book file to start reading'}
                </h1>
                <p className="mt-2 text-sm text-[var(--app-muted)]">
                  {status === 'error'
                    ? 'Try another file. Only DRM-free EPUB, MOBI, AZW3, FB2, CBZ, TXT and Markdown files are supported.'
                    : 'Pick an EPUB, MOBI, AZW3, FB2, CBZ, TXT or Markdown file from your computer. Page turning, search, highlights, and reading modes are ready when you are.'}
                </p>
                <Button
                  data-testid="empty-open-button"
                  variant="primary"
                  icon="folder-open"
                  className="mt-5"
                  onClick={() => {
                    void handleOpenClick();
                  }}
                >
                  Open Book
                </Button>
              </div>
            </div>
          )}

          {status === 'loading' && (
            <div
              role="status"
              data-testid="loading-indicator"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[var(--app-bg)] text-sm text-[var(--app-fg)]"
            >
              <span
                aria-hidden="true"
                className="h-8 w-8 animate-spin rounded-full border-2 border-[color:var(--app-border)] border-t-[var(--app-accent)]"
              />
              <span>Opening {bookName ?? 'book'}…</span>
            </div>
          )}
        </section>

        {searchOpen && ready && canSearch && (
          <SearchPanel
            query={searchQuery}
            onQueryChange={(query) => {
              setSearchQuery(query);
              setActiveSearchId(null);
            }}
            results={searchResults}
            searching={searchSearching}
            scanned={searchScanned}
            total={searchTotal}
            error={searchError}
            activeId={activeSearchId}
            focusNonce={searchFocusNonce}
            onSelect={handleSearchSelect}
            onClose={() => useReaderStore.getState().setSearchOpen(false)}
          />
        )}

        {annotationsOpen && ready && canAnnotate && (
          <AnnotationsDrawer
            annotations={annotations}
            isUnavailable={isAnnotationUnavailable}
            onUpdate={handleUpdateAnnotation}
            onDelete={handleDeleteAnnotation}
            onJump={handleJumpAnnotation}
            onClose={() => useReaderStore.getState().setAnnotationsOpen(false)}
          />
        )}
      </div>

      {selectionDraft && canAnnotate && (
        <HighlightToolbar
          draft={selectionDraft}
          onCreate={handleCreateHighlight}
          onDismiss={dismissSelection}
        />
      )}

      {errorToast && (
        <ErrorToast
          toast={errorToast}
          onDismiss={() => useReaderStore.getState().dismissToast()}
        />
      )}
    </main>
  );
}
