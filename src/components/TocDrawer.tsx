import { useMemo, useState } from 'react';
import { filterTocItems } from '../lib/toc';
import type { TocItem } from '../vendor/foliate-js/view.js';

interface TocDrawerProps {
  toc: TocItem[];
  activeLabel: string | null;
  onSelect: (href: string) => void;
  onClose: () => void;
}

interface TocNodesProps {
  items: TocItem[];
  depth: number;
  activeLabel: string | null;
  onSelect: (href: string) => void;
}

function TocNodes({ items, depth, activeLabel, onSelect }: TocNodesProps) {
  return (
    <ul className={depth === 0 ? 'space-y-0.5' : 'mt-0.5 ml-3 space-y-0.5 border-l border-[color:var(--app-border)] pl-2'}>
      {items.map((item, index) => {
        const active = activeLabel != null && item.label === activeLabel;
        return (
          <li key={`${item.href}-${index}`}>
            <button
              type="button"
              data-testid="toc-item"
              data-toc-href={item.href}
              data-depth={depth}
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelect(item.href)}
              className={`block w-full rounded-md px-2 py-1.5 text-left text-sm leading-snug transition-colors ${
                active
                  ? 'bg-[var(--app-accent-soft)] text-[var(--app-accent-text)]'
                  : 'text-[var(--app-muted)] hover:bg-[var(--app-control)] hover:text-[var(--app-fg)]'
              }`}
            >
              {item.label || item.href}
            </button>
            {item.subitems && item.subitems.length > 0 && (
              <TocNodes
                items={item.subitems}
                depth={depth + 1}
                activeLabel={activeLabel}
                onSelect={onSelect}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TocDrawer({ toc, activeLabel, onSelect, onClose }: TocDrawerProps) {
  const [filter, setFilter] = useState('');
  const visibleItems = useMemo(() => filterTocItems(toc, filter), [toc, filter]);

  return (
    <aside
      id="toc-drawer"
      data-testid="toc-drawer"
      aria-label="Table of contents"
      className="absolute inset-y-0 left-0 z-20 flex w-72 flex-col border-r border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--app-border)] px-3 py-2.5"
      >
        <h2 className="text-sm font-semibold tracking-wide text-[var(--app-fg)]">Contents</h2>
        <button
          type="button"
          data-testid="toc-close-button"
          aria-label="Close table of contents"
          onClick={onClose}
          className="rounded-md px-2 py-0.5 text-lg leading-none text-[var(--app-muted)] hover:bg-[var(--app-control)] hover:text-[var(--app-fg)]"
        >
          ×
        </button>
      </div>
      <div className="border-b border-[color:var(--app-border)] p-2">
        <input
          type="search"
          data-testid="toc-filter-input"
          aria-label="Filter chapters"
          placeholder="Filter chapters"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="w-full rounded-md border border-[color:var(--app-border)] bg-[var(--app-bg)] px-2.5 py-1.5 text-sm text-[var(--app-fg)] placeholder:text-[var(--app-muted)] focus:border-[color:var(--app-accent)] focus:outline-none"
        />
      </div>
      <nav aria-label="Chapters" className="min-h-0 flex-1 overflow-y-auto p-2">
        {visibleItems.length === 0 ? (
          <p className="px-2 py-3 text-sm text-[var(--app-muted)]">
            {toc.length === 0 ? 'This book has no table of contents.' : 'No chapters match the filter.'}
          </p>
        ) : (
          <TocNodes
            items={visibleItems}
            depth={0}
            activeLabel={activeLabel}
            onSelect={onSelect}
          />
        )}
      </nav>
    </aside>
  );
}
