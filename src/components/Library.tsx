import { useEffect } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { LibraryBook } from '../lib/library';
import { useLibraryStore } from '../stores/library';
import { usePreferencesStore } from '../stores/preferences';

const primaryButton =
  'rounded-md bg-[var(--app-accent)] px-3 py-1.5 text-sm font-semibold text-[var(--app-accent-fg)] transition-colors hover:bg-[var(--app-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton =
  'rounded-md border border-[color:var(--app-border)] bg-[var(--app-control)] px-3 py-1.5 text-sm text-[var(--app-fg)] transition-colors hover:bg-[var(--app-control-hover)]';

function BookCard({ book, progress }: { book: LibraryBook; progress: number }) {
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const badge = book.format === 'epub' ? 'EPUB' : 'MD';
  const coverSrc = book.coverPath ? convertFileSrc(book.coverPath) : null;
  const initial = (book.title.trim()[0] ?? '?').toUpperCase();

  return (
    <li
      data-testid="library-book"
      data-book-id={book.id}
      data-format={book.format}
      data-missing={book.exists ? 'false' : 'true'}
      onClick={() => useLibraryStore.getState().openBook(book)}
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-sm transition-shadow hover:shadow-lg"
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
            className="text-4xl font-bold text-[var(--app-muted)]"
          >
            {initial}
          </span>
        )}
        <span
          data-testid="book-format-badge"
          className="absolute top-2 right-2 rounded bg-[var(--app-accent)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--app-accent-fg)]"
        >
          {badge}
        </span>
        {!book.exists && (
          <div
            data-testid="book-missing"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 p-3 text-center text-white"
          >
            <p className="text-sm font-semibold">File not found</p>
            <button
              type="button"
              data-testid="locate-file-button"
              onClick={(event) => {
                event.stopPropagation();
                void useLibraryStore.getState().locateBook(book.id);
              }}
              className="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 hover:bg-slate-200"
            >
              Locate file…
            </button>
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
          <span data-testid="book-progress-text" className="text-[11px] text-[var(--app-muted)]">
            {percent}%
          </span>
          <button
            type="button"
            data-testid="book-delete-button"
            aria-label={`Delete ${book.title}`}
            onClick={(event) => {
              event.stopPropagation();
              void useLibraryStore.getState().deleteBook(book.id);
            }}
            className={`${secondaryButton} px-2 py-0.5 text-xs`}
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}

export default function Library() {
  const books = useLibraryStore((state) => state.books);
  const loaded = useLibraryStore((state) => state.loaded);
  const error = useLibraryStore((state) => state.error);
  const progressByBookId = useLibraryStore((state) => state.progressByBookId);
  const theme = usePreferencesStore((state) => state.theme);
  const hydrated = usePreferencesStore((state) => state.hydrated);

  useEffect(() => {
    void useLibraryStore.getState().loadBooks();
  }, []);

  const handleAdd = () => {
    void useLibraryStore
      .getState()
      .pickAndOpen()
      .catch((pickerError: unknown) => {
        console.warn('Failed to open file picker', pickerError);
      });
  };

  return (
    <main
      data-theme={theme}
      data-testid="library-view"
      data-preferences-hydrated={hydrated ? 'true' : 'false'}
      className="flex h-full flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--app-fg)]"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-[color:var(--app-border)] bg-[var(--app-panel)] px-4 py-3">
        <span className="text-xs font-semibold tracking-[0.2em] text-[var(--app-accent-text)] uppercase">
          Lume
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--app-fg)]">Your Library</h1>
        <button
          type="button"
          data-testid="library-add-button"
          onClick={handleAdd}
          className={`${primaryButton} ml-auto`}
        >
          Add Book
        </button>
      </header>

      <section className="min-h-0 flex-1 overflow-y-auto p-6">
        {error && (
          <p
            role="alert"
            data-testid="library-error"
            className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
          >
            {error}
          </p>
        )}

        {loaded && books.length === 0 && (
          <div
            data-testid="library-empty"
            className="mx-auto mt-16 w-full max-w-md rounded-2xl border border-[color:var(--app-border)] bg-[var(--app-panel)] p-8 text-center shadow-sm"
          >
            <p className="text-sm font-semibold text-[var(--app-fg)]">No books yet</p>
            <p className="mt-2 text-sm text-[var(--app-muted)]">
              Add an EPUB or Markdown file to start your library.
            </p>
            <button
              type="button"
              data-testid="library-empty-add-button"
              onClick={handleAdd}
              className={`${primaryButton} mt-5`}
            >
              Add Book
            </button>
          </div>
        )}

        {books.length > 0 && (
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
    </main>
  );
}
