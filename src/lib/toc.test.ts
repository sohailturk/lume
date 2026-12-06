import { describe, expect, it } from 'vitest';
import type { TocItem } from '../vendor/foliate-js/view.js';
import { filterTocItems } from './toc';

const toc: TocItem[] = [
  {
    label: 'Getting Started',
    href: 'text/ch1.xhtml',
    subitems: [{ label: 'Installation', href: 'text/ch1.xhtml#install' }],
  },
  {
    label: 'Long Code Lines',
    href: 'text/ch2.xhtml',
    subitems: [{ label: 'Rust Example', href: 'text/ch2.xhtml#rust' }],
  },
  { label: 'Unknown Language', href: 'text/ch3.xhtml' },
];

describe('filterTocItems', () => {
  it('returns all items for an empty or whitespace query', () => {
    expect(filterTocItems(toc, '')).toBe(toc);
    expect(filterTocItems(toc, '   ')).toBe(toc);
  });

  it('keeps matching items with all their children', () => {
    const result = filterTocItems(toc, 'getting');
    expect(result).toHaveLength(1);
    expect(result[0].label).toBe('Getting Started');
    expect(result[0].subitems).toHaveLength(1);
  });

  it('keeps a parent when only a nested child matches', () => {
    const result = filterTocItems(toc, 'rust');
    expect(result).toHaveLength(1);
    expect(result[0].label).toBe('Long Code Lines');
    expect(result[0].subitems).toEqual([
      { label: 'Rust Example', href: 'text/ch2.xhtml#rust' },
    ]);
  });

  it('returns an empty list when nothing matches', () => {
    expect(filterTocItems(toc, 'zzz')).toEqual([]);
  });
});
