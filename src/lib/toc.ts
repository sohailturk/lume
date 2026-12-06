import type { TocItem } from '../vendor/foliate-js/view.js';

/**
 * Filters a nested TOC by case-insensitive label substring. A matching parent
 * keeps all of its children; a non-matching parent is kept only when a
 * descendant matches.
 */
export function filterTocItems(items: TocItem[], query: string): TocItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  const result: TocItem[] = [];
  for (const item of items) {
    const selfMatch = item.label.toLowerCase().includes(needle);
    const children = item.subitems
      ? selfMatch
        ? item.subitems
        : filterTocItems(item.subitems, query)
      : undefined;
    if (selfMatch || (children && children.length > 0)) {
      result.push({ ...item, subitems: children });
    }
  }
  return result;
}
