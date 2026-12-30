import { useEffect, useRef } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { LibraryBook } from '../lib/library';
import { formatBadge } from '../lib/formats';
import { hasSearchResults } from '../lib/library-search';
import { useChromeStore } from '../stores/chrome';
import { useLibraryStore } from '../stores/library';
import { usePreferencesStore } from '../stores/preferences';
import { useReaderStore } from '../stores/reader';
import { Button } from './Button';
import { ErrorToast } from './ErrorToast';
import { Icon, LumeMark } from './Icon';
import {
  FullscreenButton,
  HideTopBarButton,
  ShowTopBarButton,
} from './WindowControls';

function BookCard({ book, progress }: { book: LibraryBook; progress: number }) {
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const badge = formatBadge(book.format);
  const coverSrc = book.coverPath ? convertFileSrc(book.coverPath) : null;
  const initial = (book.title.trim()[0] ?? '?').toUpperCase();

  return (
    <li
      data-testid="library-book"
      data-book-id={book.id}
      data-format={book.format}
      data-missing={book.exists ? 'false' : 'true'}
      onClick={() => useLibraryStore.getState().openBook(book)}
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-black/10"
    >
      <div className="relative flex aspect-[2/3] items-center justify-center overflow-hidden bg-[var(--app-control)]">
        {coverSrc ? (
          <img
            data-testid="book-cover"
            src={coverSrc}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : (
          <span
            data-testid="book-cover-fallback"
            className="flex h-20 w-20 items-center justify-center rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] text-3xl font-bold text-[var(--app-accent-text)] shadow-sm"
          >
            {initial}
          </span>
        )}
        <span
          data-testid="book-format-badge"
          className={`absolute top-2 right-2 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide shadow-sm ${
            book.format === 'epub'
              ? 'bg-[var(--app-accent)] text-[var(--app-accent-fg)]'
              : 'border border-[color:var(--app-accent)] bg-[var(--app-panel)] text-[var(--app-accent-text)]'
          }`}
        >
          {badge}
        </span>
        {!book.exists && (
          <div
            data-testid="book-missing"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/70 p-3 text-center text-white backdrop-blur-[1px]"
          >
            <Icon name="alert" size={22} />
            <p className="text-sm font-semibold">File not found</p>
            <Button
              data-testid="locate-file-button"
              variant="primary"
              size="sm"
              icon="locate"
              onClick={(event) => {
                event.stopPropagation();
                void useLibraryStore.getState().locateBook(book.id);
              }}
            >
              Locate file…
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <h2 data-testid="book-title" className="line-clamp-2 text-sm font-semibold">
          {book.title}
        </h2>
        <p data-testid="book-author" className="text-xs text-[var(--app-muted)]">
          {book.author || 'Unknown author'}
        </p>
        <div className="mt-auto flex items-center gap-2 pt-2">
          <div
            data-testid="book-progress-bar"
            role="progressbar"
            aria-label={`Reading progress for ${book.title}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--app-border)]"
          >
            <div
              data-testid="book-progress-fill"
              className="h-full rounded-full bg-[var(--app-accent)]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span
            data-testid="book-progress-text"
            className="text-[11px] font-medium tabular-nums text-[var(--app-muted)]"
          >
            {percent}%
          </span>
          <Button
            data-testid="book-delete-button"
            aria-label={`Delete ${book.title}`}
            title={`Delete ${book.title}`}
            variant="danger"
            size="iconSm"
            icon="trash"
            onClick={(event) => {
              event.stopPropagation();
              void useLibraryStore.getState().deleteBook(book.id);
            }}
          />
        </div>
      </div>
    </li>
  );
}

export default function Library() {
  const books = useLibraryStore((state) => state.books);
  const loaded = useLibraryStore((state) => state.loaded);
  const error = useLibraryStore((state) => state.error);
  const errorToast = useReaderStore((state) => state.errorToast);
  const topBarHidden = useChromeStore((state) => state.topBarHidden);
  const progressByBookId = useLibraryStore((state) => state.progressByBookId);
  const theme = usePreferencesStore((state) => state.theme);
  const hydrated = usePreferencesStore((state) => state.hydrated);
  const searchQuery = useLibraryStore((state) => state.searchQuery);
  const searchResults = useLibraryStore((state) => state.searchResults);
  const searching = useLibraryStore((state) => state.searching);
  const searchError = useLibraryStore((state) => state.searchError);
  const focusSearchNonce = useLibraryStore((state) => state.focusSearchNonce);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void useLibraryStore.getState().loadBooks();
  }, []);

  useEffect(() => {
    if (focusSearchNonce === 0) return;
    const input = searchInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusSearchNonce]);

  const handleAdd = () => {
    void useLibraryStore
      .getState()
      .pickAndOpen()
      .catch((pickerError: unknown) => {
        console.warn('Failed to open file picker', pickerError);
        useReaderStore
          .getState()
          .showError(
            'Could not open file picker',
            pickerError instanceof Error ? pickerError.message : String(pickerError),
          );
      });
  };

  const trimmedQuery = searchQuery.trim();
  const showSearchResults = trimmedQuery.length > 0;

  return (
    <main
      data-theme={theme}
      data-testid="library-view"
      data-preferences-hydrated={hydrated ? 'true' : 'false'}
      className="relative flex h-full flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--app-fg)]"
    >
      {!topBarHidden && (
      <header id="library-topbar" data-testid="top-bar" className="lume-topbar lume-header">
        <div className="lume-header-row">
          <div className="lume-header-group lume-header-brand">
            <LumeMark size={26} />
            <span className="lume-wordmark">Lume</span>
          </div>
          <span className="lume-divider" aria-hidden="true" />
          <h1 className="shrink-0 text-2xl font-bold tracking-tight whitespace-nowrap text-[var(--app-fg)]">
            Your Library
          </h1>
          <span className="lume-header-spacer" aria-hidden="true" />
          <div className="lume-header-group lume-library-search">
            <div className="lume-field min-w-0 flex-1">
              <Icon name="search" size={15} className="lume-field-icon" />
              <input
                ref={searchInputRef}
                type="search"
                data-testid="library-search-input"
                aria-label="Search library"
                placeholder="Search books, authors, annotations"
                value={searchQuery}
                onChange={(event) => {
                  void useLibraryStore.getState().runSearch(event.target.value);
                }}
                className="lume-input"
              />
            </div>
            {searchQuery && (
              <Button
                data-testid="library-search-clear"
                aria-label="Clear library search"
                title="Clear search"
                variant="ghost"
                size="iconSm"
                icon="close"
                onClick={() => useLibraryStore.getState().clearSearch()}
              />
            )}
          </div>
          <div className="lume-header-group lume-header-actions">
            <FullscreenButton />
            <Button
              data-testid="library-add-button"
              variant="primary"
              icon="book-plus"
              onClick={handleAdd}
            >
              Add Book
            </Button>
            <HideTopBarButton controlsId="library-topbar" />
          </div>
        </div>
      </header>
      )}
      {topBarHidden && <ShowTopBarButton controlsId="library-topbar" />}

      <section className="lume-scroll min-h-0 flex-1 overflow-y-auto p-6">
        {error && (
          <p
            role="alert"
            data-testid="library-error"
            className="mb-4 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
          >
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}

        {showSearchResults && (
          <div data-testid="library-search-results" className="space-y-6">
            {searchError && (
              <p
                role="alert"
                data-testid="library-search-error"
                className="flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
              >
                <Icon name="alert" size={16} />
                {searchError}
              </p>
            )}
            <p
              data-testid="library-search-status"
              role="status"
              className="flex items-center gap-2 text-xs text-[var(--app-muted)]"
            >
              {searching && <Icon name="search" size={14} />}
              {searching
                ? 'Searching…'
                : hasSearchResults(searchResults)
                  ? `${searchResults.books.length} book${searchResults.books.length === 1 ? '' : 's'}, ${searchResults.annotations.length} annotation${searchResults.annotations.length === 1 ? '' : 's'} for “${trimmedQuery}”`
                  : !searchError
                    ? `No matches for “${trimmedQuery}”`
                    : ''}
            </p>

            {searchResults.books.length > 0 && (
              <section data-testid="library-search-books-group">
                <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-[0.15em] text-[var(--app-accent-text)] uppercase">
                  <Icon name="book" size={14} />
                  Books ({searchResults.books.length})
                </h2>
                <ul data-testid="library-search-books" className="grid gap-2">
                  {searchResults.books.map((book) => (
                    <li key={book.id}>
                      <button
                        type="button"
                        data-testid="library-search-book"
                        data-book-id={book.id}
                        onClick={() => useLibraryStore.getState().openSearchBook(book)}
                        className="flex w-full items-center gap-3 rounded-xl border border-[color:var(--app-border)] bg-[var(--app-panel)] px-3 py-2.5 text-left shadow-sm transition-all duration-150 hover:-translate-y-px hover:bg-[var(--app-control)] hover:shadow-md"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--app-accent-soft)] text-[var(--app-accent-text)]">
                          <Icon name="book-open" size={17} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            data-testid="library-search-book-title"
                            className="block truncate text-sm font-semibold text-[var(--app-fg)]"
                          >
                            {book.title}
                          </span>
                          <span
                            data-testid="library-search-book-author"
                            className="block truncate text-xs text-[var(--app-muted)]"
                          >
                            {book.author || 'Unknown author'}
                          </span>
                        </span>
                        <span className="rounded-md border border-[color:var(--app-border)] bg-[var(--app-control)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--app-muted)]">
                          {formatBadge(book.format)}
                        </span>
                        <Icon name="chevron-right" size={15} className="text-[var(--app-muted)]" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {searchResults.annotations.length > 0 && (
              <section data-testid="library-search-annotations-group">
                <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-[0.15em] text-[var(--app-accent-text)] uppercase">
                  <Icon name="annotations" size={14} />
                  Annotations ({searchResults.annotations.length})
                </h2>
                <ul data-testid="library-search-annotations" className="grid gap-2">
                  {searchResults.annotations.map((annotation) => (
                    <li key={annotation.id}>
                      <button
                        type="button"
                        data-testid="library-search-annotation"
                        data-annotation-id={annotation.id}
                        data-book-id={annotation.bookId}
                        onClick={() =>
                          useLibraryStore.getState().openAnnotationResult(annotation)
                        }
                        className="flex w-full items-center gap-3 rounded-xl border border-[color:var(--app-border)] bg-[var(--app-panel)] px-3 py-2.5 text-left shadow-sm transition-all duration-150 hover:-translate-y-px hover:bg-[var(--app-control)] hover:shadow-md"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--app-accent-soft)] text-[var(--app-accent-text)]">
                          <Icon name="annotations" size={17} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            data-testid="library-search-annotation-book"
                            className="block truncate text-[11px] font-semibold tracking-wide text-[var(--app-muted)] uppercase"
                          >
                            {annotation.bookTitle}
                          </span>
                          <span
                            data-testid="library-search-annotation-text"
                            className="mt-0.5 block truncate text-sm text-[var(--app-fg)]"
                          >
                            {annotation.selectedText}
                          </span>
                          {annotation.note && (
                            <span
                              data-testid="library-search-annotation-note"
                              className="mt-0.5 block truncate text-xs text-[var(--app-muted)]"
                            >
                              {annotation.note}
                            </span>
                          )}
                        </span>
                        <Icon name="chevron-right" size={15} className="text-[var(--app-muted)]" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {!showSearchResults && loaded && books.length === 0 && (
          <div
            data-testid="library-empty"
            className="mx-auto mt-16 w-full max-w-md rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-8 text-center shadow-sm"
          >
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-accent-soft)] text-[var(--app-accent-text)]">
              <Icon name="library" size={26} />
            </div>
            <p className="text-base font-semibold text-[var(--app-fg)]">No books yet</p>
            <p className="mt-2 text-sm text-[var(--app-muted)]">
              Add an EPUB, MOBI, AZW3, FB2, CBZ, TXT or Markdown file to start your library.
            </p>
            <Button
              data-testid="library-empty-add-button"
              variant="primary"
              icon="book-plus"
              className="mt-5"
              onClick={handleAdd}
            >
              Add Book
            </Button>
          </div>
        )}

        {!showSearchResults && books.length > 0 && (
          <ul
            data-testid="library-grid"
            className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4"
          >
            {books.map((book) => (
              <BookCard key={book.id} book={book} progress={progressByBookId[book.id] ?? 0} />
            ))}
          </ul>
        )}
      </section>

      {errorToast && (
        <ErrorToast
          toast={errorToast}
          onDismiss={() => useReaderStore.getState().dismissToast()}
        />
      )}
    </main>
  );
}
