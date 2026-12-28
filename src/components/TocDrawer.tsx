import { useMemo, useState } from 'react';
import { filterTocItems } from '../lib/toc';
import type { TocItem } from '../vendor/foliate-js/view.js';
import { Button } from './Button';
import { Icon } from './Icon';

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
              className={`group flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm leading-snug transition-colors ${
                active
                  ? 'bg-[var(--app-accent-soft)] font-medium text-[var(--app-accent-text)]'
                  : 'text-[var(--app-muted)] hover:bg-[var(--app-control)] hover:text-[var(--app-fg)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                  active ? 'bg-[var(--app-accent)]' : 'bg-transparent group-hover:bg-[var(--app-border)]'
                }`}
              />
              <span className="min-w-0 flex-1 break-words">{item.label || item.href}</span>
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
      className="absolute inset-y-0 left-0 z-20 flex w-72 flex-col border-r border-[color:var(--app-border)] bg-[var(--app-panel)] shadow-2xl shadow-black/20"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--app-border)] px-3 py-2.5">
        <h2 className="lume-panel-title">
          <Icon name="contents" size={15} className="text-[var(--app-accent-text)]" />
          Contents
        </h2>
        <Button
          data-testid="toc-close-button"
          aria-label="Close table of contents"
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
            type="search"
            data-testid="toc-filter-input"
            aria-label="Filter chapters"
            placeholder="Filter chapters"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="lume-input"
          />
        </div>
      </div>
      <nav aria-label="Chapters" className="lume-scroll min-h-0 flex-1 overflow-y-auto p-2">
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
