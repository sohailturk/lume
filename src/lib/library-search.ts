import type { Book } from '../types';

export interface AnnotationSearchResult {
  id: string;
  bookId: string;
  bookTitle: string;
  anchor: string;
  selectedText: string;
  note: string;
  color: string;
  createdAt: string;
}

export interface LibrarySearchResults {
  books: Book[];
  annotations: AnnotationSearchResult[];
}

export const EMPTY_LIBRARY_SEARCH: LibrarySearchResults = {
  books: [],
  annotations: [],
};

export function hasSearchResults(results: LibrarySearchResults): boolean {
  return results.books.length > 0 || results.annotations.length > 0;
}
