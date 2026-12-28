import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { InBookSearchResult } from '../lib/search';
import { Button } from './Button';
import { Icon } from './Icon';

interface SearchPanelProps {
  query: string;
  onQueryChange: (query: string) => void;
  results: InBookSearchResult[];
  searching: boolean;
  scanned: number;
  total: number;
  error: string | null;
  activeId: string | null;
  focusNonce: number;
  onSelect: (result: InBookSearchResult) => void;
  onClose: () => void;
}

export function SearchPanel({
  query,
  onQueryChange,
  results,
  searching,
  scanned,
  total,
  error,
  activeId,
  focusNonce,
  onSelect,
  onClose,
}: SearchPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusNonce]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || results.length === 0) return;
    event.preventDefault();
    const currentIndex = results.findIndex((result) => result.id === activeId);
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % results.length;
    onSelect(results[nextIndex]);
  };

  const trimmed = query.trim();

  return (
    <aside
      data-testid="search-panel"
      aria-label="Search in book"
      className="absolute inset-y-0 right-0 z-20 flex w-80 flex-col border-l border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-2xl shadow-black/20"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--app-border)] px-3 py-2.5">
        <h2 className="lume-panel-title">
          <Icon name="search" size={15} className="text-[var(--app-accent-text)]" />
          Search in Book
        </h2>
        <Button
          data-testid="search-close-button"
          aria-label="Close search"
          title="Close"
          variant="ghost"
          size="iconSm"
          icon="close"
          onClick={onClose}
        />
      </div>

      <div className="border-b border-[color:var(--app-border)] p-2">
        <div className="lume-field">
          <Icon name="search" size={14} className="lume-field-icon" />
          <input
            ref={inputRef}
            type="search"
            data-testid="inbook-search-input"
            aria-label="Search text in book"
            placeholder="Find in book"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            className="lume-input"
          />
        </div>
        <div
          data-testid="inbook-search-status"
          role="status"
          className="mt-2 flex items-center gap-1.5 px-1 text-xs text-[var(--app-muted)]"
        >
          {searching && <Icon name="search" size={12} />}
          {!trimmed
            ? 'Type to search this book'
            : searching
              ? `Searching${total > 0 ? ` ${scanned}/${total}` : ''}…`
              : results.length > 0
                ? `${results.length} match${results.length === 1 ? '' : 'es'}`
                : 'No matches'}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          data-testid="inbook-search-error"
          className="m-2 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-2.5 py-2 text-xs text-red-800"
        >
          <Icon name="alert" size={14} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}

      <ul
        data-testid="inbook-search-results"
        className="lume-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2"
      >
        {results.map((result) => {
          const active = result.id === activeId;
          return (
            <li key={result.id}>
              <button
                type="button"
                data-testid="inbook-search-result"
                data-result-id={result.id}
                data-result-label={result.label}
                aria-current={active ? 'true' : undefined}
                onClick={() => onSelect(result)}
                className={`w-full rounded-lg border px-2.5 py-2 text-left text-sm leading-snug transition-colors ${
                  active
                    ? 'border-[color:var(--app-accent)] bg-[var(--app-accent-soft)] text-[var(--app-accent-text)]'
                    : 'border-transparent text-[var(--app-fg)] hover:border-[color:var(--app-border)] hover:bg-[var(--app-control)]'
                }`}
              >
                <span className="mb-0.5 block truncate text-[11px] font-semibold tracking-wide text-[var(--app-muted)] uppercase">
                  {result.label}
                </span>
                <span data-testid="inbook-search-snippet" className="block break-words">
                  {result.pre}
                  <mark className="rounded-sm bg-yellow-200 px-0.5 text-slate-900">
                    {result.match}
                  </mark>
                  {result.post}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
