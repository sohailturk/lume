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
    <ul className={depth === 0 ? 'space-y-0.5' : 'mt-0.5 ml-3 space-y-0.5 border-l border-slate-800 pl-2'}>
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
                  ? 'bg-sky-500/15 text-sky-300'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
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
      className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/95"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <h2 className="text-sm font-semibold tracking-wide text-slate-200">Contents</h2>
        <button
          type="button"
          data-testid="toc-close-button"
          aria-label="Close table of contents"
          onClick={onClose}
          className="rounded-md px-2 py-0.5 text-lg leading-none text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          ×
        </button>
      </div>
      <div className="border-b border-slate-800 p-2">
        <input
          type="search"
          data-testid="toc-filter-input"
          aria-label="Filter chapters"
          placeholder="Filter chapters"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </div>
      <nav aria-label="Chapters" className="min-h-0 flex-1 overflow-y-auto p-2">
        {visibleItems.length === 0 ? (
          <p className="px-2 py-3 text-sm text-slate-400">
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
