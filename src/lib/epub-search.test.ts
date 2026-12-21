import { describe, expect, it } from 'vitest';
import type { FoliateBook } from '../vendor/foliate-js/view.js';
import { searchEpubBook, tocLabelsBySection } from './epub-search';

describe('EPUB search helpers', () => {
  it('maps spine indices to the first resolved TOC label, including nested items', () => {
    const book = {
      sections: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      toc: [
        { label: ' Getting Started ', href: 'ch1.xhtml' },
        {
          label: 'Part Two',
          href: 'ch2.xhtml',
          subitems: [{ label: 'Long Code Lines', href: 'ch2.xhtml#code' }],
        },
        { label: 'Chapter 3: Unknown Language', href: 'ch3.xhtml' },
        { label: 'External', href: 'https://example.com' },
      ],
      resolveHref(href: string) {
        if (href.startsWith('ch1')) return { index: 0, anchor: () => null };
        if (href.startsWith('ch2')) return { index: 1, anchor: () => null };
        if (href.startsWith('ch3')) return { index: 2, anchor: () => null };
        return null;
      },
    } as unknown as FoliateBook;
    const labels = tocLabelsBySection(book);
    expect(labels.get(0)).toBe('Getting Started');
    expect(labels.get(1)).toBe('Part Two');
    expect(labels.get(2)).toBe('Chapter 3: Unknown Language');
  });

  it('returns an empty result for blank queries or empty books', async () => {
    const view = {
      renderer: { getContents: () => [] },
    };
    const emptyBook = { sections: [], toc: [] } as unknown as FoliateBook;
    expect(
      await searchEpubBook({
        view: view as never,
        book: emptyBook,
        query: '   ',
      }),
    ).toEqual([]);
    expect(
      await searchEpubBook({
        view: view as never,
        book: emptyBook,
        query: 'marker',
      }),
    ).toEqual([]);
  });
});
