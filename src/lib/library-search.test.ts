import { describe, expect, it } from 'vitest';
import {
  EMPTY_LIBRARY_SEARCH,
  hasSearchResults,
  type AnnotationSearchResult,
  type LibrarySearchResults,
} from './library-search';
import type { Book } from '../types';

const book: Book = {
  id: 'b1',
  title: 'Sample Code',
  author: 'Lume Fixtures',
  filePath: 'C:/books/sample-code.epub',
  format: 'epub',
  coverPath: null,
  addedAt: '2026-01-01T00:00:00.000Z',
  lastOpenedAt: null,
};

const annotation: AnnotationSearchResult = {
  id: 'a1',
  bookId: 'b1',
  bookTitle: 'Sample Code',
  anchor: 'epubcfi(/6/2!/4/2)',
  selectedText: 'LUME_CH1_MARKER',
  note: 'remember this note',
  color: 'yellow',
  createdAt: '2026-01-02T00:00:00.000Z',
};

describe('library search result helpers', () => {
  it('reports whether either result group has matches', () => {
    expect(hasSearchResults(EMPTY_LIBRARY_SEARCH)).toBe(false);
    const booksOnly: LibrarySearchResults = { books: [book], annotations: [] };
    expect(hasSearchResults(booksOnly)).toBe(true);
    const annotationsOnly: LibrarySearchResults = {
      books: [],
      annotations: [annotation],
    };
    expect(hasSearchResults(annotationsOnly)).toBe(true);
  });
});
