import { describe, expect, it } from 'vitest';
import {
  buildExportGroups,
  formatAnnotationsMarkdown,
  suggestExportFileName,
  type LocatedAnnotation,
} from './export';
import type { Annotation } from '../types';

function annotation(overrides: Partial<Annotation> & Pick<Annotation, 'id' | 'selectedText' | 'note'>): Annotation {
  return {
    bookId: 'book-1',
    anchor: 'epubcfi(/6/2!/4/2)',
    color: 'yellow',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Markdown export formatter', () => {
  it('formats the title, author, grouped headings, quotes, notes and separators', () => {
    const markdown = formatAnnotationsMarkdown({
      title: 'Sample Code',
      author: 'Lume Fixtures',
      groups: [
        {
          heading: 'Getting Started',
          entries: [
            { selectedText: 'LUME_CH1_MARKER', note: 'First note' },
            { selectedText: 'Second highlight', note: 'Second note' },
          ],
        },
        {
          heading: 'Long Code Lines',
          entries: [{ selectedText: 'LUME_CH2_MARKER', note: 'Long line note' }],
        },
      ],
    });

    expect(markdown).toBe(
      [
        '# Highlights — Sample Code',
        '_by Lume Fixtures_',
        '',
        '## Getting Started',
        '> LUME_CH1_MARKER',
        '',
        'First note',
        '',
        '---',
        '> Second highlight',
        '',
        'Second note',
        '',
        '---',
        '',
        '## Long Code Lines',
        '> LUME_CH2_MARKER',
        '',
        'Long line note',
        '',
        '---',
        '',
      ].join('\n'),
    );
  });

  it('skips empty note paragraphs but keeps the highlight quote', () => {
    const markdown = formatAnnotationsMarkdown({
      title: 'Sample Code',
      author: 'Lume Fixtures',
      groups: [
        {
          heading: 'Getting Started',
          entries: [
            { selectedText: 'Highlight without note', note: '' },
            { selectedText: 'Whitespace note', note: '   \n  ' },
          ],
        },
      ],
    });
    expect(markdown).toBe(
      [
        '# Highlights — Sample Code',
        '_by Lume Fixtures_',
        '',
        '## Getting Started',
        '> Highlight without note',
        '',
        '---',
        '> Whitespace note',
        '',
        '---',
        '',
      ].join('\n'),
    );
    expect(markdown).not.toContain('\n\n\n');
  });

  it('omits the byline for books without an author and handles multi-line selections', () => {
    const markdown = formatAnnotationsMarkdown({
      title: 'Lume Technical Sample',
      author: '',
      groups: [
        {
          heading: 'Python Example',
          entries: [{ selectedText: 'line one\nline two', note: 'Note' }],
        },
      ],
    });
    expect(markdown).toBe(
      [
        '# Highlights — Lume Technical Sample',
        '',
        '## Python Example',
        '> line one',
        '> line two',
        '',
        'Note',
        '',
        '---',
        '',
      ].join('\n'),
    );
  });

  it('produces a valid heading-only document when there are no groups', () => {
    expect(formatAnnotationsMarkdown({ title: 'Empty', author: '', groups: [] })).toBe(
      '# Highlights — Empty\n',
    );
  });
});

describe('export grouping and document order', () => {
  it('sorts by order key and groups by chapter/heading in first-appearance order', () => {
    const late = annotation({ id: 'late', selectedText: 'Late', note: 'Note 2' });
    const early = annotation({ id: 'early', selectedText: 'Early', note: 'Note 1' });
    const middle = annotation({ id: 'middle', selectedText: 'Middle', note: 'Note 0' });
    const items: LocatedAnnotation[] = [
      { annotation: late, heading: 'Chapter 2', groupKey: 'spine-1', order: [1, 6, 4, 2] },
      { annotation: middle, heading: 'Chapter 1', groupKey: 'spine-0', order: [0, 6, 4, 10] },
      { annotation: early, heading: 'Chapter 1', groupKey: 'spine-0', order: [0, 6, 4, 2] },
    ];
    const groups = buildExportGroups(items);
    expect(groups.map((group) => group.heading)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(groups[0].entries.map((entry) => entry.selectedText)).toEqual(['Early', 'Middle']);
    expect(groups[1].entries.map((entry) => entry.selectedText)).toEqual(['Late']);
  });
});

describe('export file name suggestion', () => {
  it('sanitizes the title and always uses the .md extension', () => {
    expect(suggestExportFileName('Sample Code')).toBe('Highlights - Sample Code.md');
    expect(suggestExportFileName('A/B: "C"?')).toBe('Highlights - AB C.md');
    expect(suggestExportFileName('   ')).toBe('Highlights - Book.md');
  });
});
