import { describe, expect, it } from 'vitest';
import type {
  Annotation,
  Book,
  BookFormat,
  Preference,
  ReaderPreferences,
  ReadingProgress,
} from '../types';

describe('shared reader types', () => {
  it('accept the shapes specified in SPEC.md', () => {
    const format: BookFormat = 'epub';
    const book: Book = {
      id: '00000000-0000-4000-8000-000000000000',
      title: 'Sample Code',
      author: 'Lume Fixtures',
      filePath: 'C:\\books\\sample-code.epub',
      format,
      coverPath: null,
      addedAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: null,
    };
    const progress: ReadingProgress = {
      bookId: book.id,
      cfi: 'epubcfi(/6/2!/4/2/1:0)',
      anchor: null,
      offset: null,
      quote: null,
      scrollPercent: 0.25,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const preference: Preference = { key: 'readingMode', value: '"scroll"' };
    const annotation: Annotation = {
      id: '00000000-0000-4000-8000-000000000001',
      bookId: book.id,
      anchor: 'epubcfi(/6/2!/4/2/1:0)',
      selectedText: 'Lume',
      note: 'note',
      color: 'yellow',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const preferences: ReaderPreferences = {
      theme: 'light',
      fontFamily: 'serif',
      fontSize: 18,
      lineHeight: 1.6,
      maxWidth: 720,
      readingMode: 'paginated',
    };

    // Markdown variants use null for EPUB-only fields.
    const markdownBook: Book = { ...book, format: 'md', coverPath: null };
    const markdownProgress: ReadingProgress = {
      ...progress,
      cfi: null,
      anchor: 'python-example',
      offset: 12,
      quote: 'Python Example',
    };

    // @ts-expect-error BookFormat is limited to supported reader formats
    const badFormat: BookFormat = 'pdf';
    // @ts-expect-error readingMode is limited to 'paginated' | 'scroll'
    const badMode: ReaderPreferences['readingMode'] = 'continuous';
    // @ts-expect-error ReaderPreferences requires all fields
    const incomplete: ReaderPreferences = { theme: 'light' };

    expect([
      book.format,
      markdownBook.format,
      progress.scrollPercent,
      markdownProgress.anchor,
      preference.key,
      annotation.color,
      preferences.readingMode,
      badFormat,
      badMode,
      incomplete,
    ]).toHaveLength(10);
  });
});
