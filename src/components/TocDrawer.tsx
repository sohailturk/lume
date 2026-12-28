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
    <ul className={depth === 0 ? 'lume-toc-list' : 'lume-toc-list lume-toc-nested'}>
      {items.map((item, index) => {
        const active = activeLabel != null && item.label === activeLabel;
        return (
          <li key={`${item.href}-${index}`} className="lume-toc-entry">
            <button
              type="button"
              data-testid="toc-item"
              data-toc-href={item.href}
              data-depth={depth}
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelect(item.href)}
              className="lume-toc-item"
            >
              <span className="lume-toc-label">{item.label || item.href}</span>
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
      className="lume-toc-drawer absolute inset-y-0 left-0 z-20 flex w-80 flex-col border-r border-[color:var(--app-border)] shadow-2xl shadow-black/20"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--app-border)] px-3 py-2.5">
        <h2 className="lume-panel-title">
          <Icon name="contents" size={15} className="text-[var(--app-accent-text)]" />
          Contents
          {toc.length > 0 && (
            <span className="lume-toc-count">
              {filter.trim() ? `${visibleItems.length}/${toc.length}` : toc.length}
            </span>
          )}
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
      <nav aria-label="Chapters" className="lume-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        {visibleItems.length === 0 ? (
          <p className="lume-toc-empty">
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
