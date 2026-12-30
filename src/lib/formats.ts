import type { BookFormat } from '../types';

export const BOOK_FORMAT_EXTENSIONS: Record<BookFormat, string> = {
  epub: 'epub',
  md: 'md',
  mobi: 'mobi',
  azw3: 'azw3',
  fb2: 'fb2',
  cbz: 'cbz',
  txt: 'txt',
};

export const BOOK_FORMAT_LABELS: Record<BookFormat, string> = {
  epub: 'EPUB',
  md: 'MD',
  mobi: 'MOBI',
  azw3: 'AZW3',
  fb2: 'FB2',
  cbz: 'CBZ',
  txt: 'TXT',
};

export const BOOK_FORMATS: BookFormat[] = [
  'epub',
  'md',
  'mobi',
  'azw3',
  'fb2',
  'cbz',
  'txt',
];

export function isBookFormat(value: unknown): value is BookFormat {
  return typeof value === 'string' && (BOOK_FORMATS as string[]).includes(value);
}

export function formatBadge(format: BookFormat | string): string {
  return BOOK_FORMAT_LABELS[format as BookFormat] ?? String(format).toUpperCase();
}

/** Formats rendered by the Shadow DOM surface (Markdown and safe plain text). */
export function isSurfaceFormat(format: BookFormat | null | undefined): boolean {
  return format === 'md' || format === 'txt';
}

/**
 * Text search works for every format except CBZ, whose pages are images with
 * no text document to scan.
 */
export function supportsTextSearch(format: BookFormat | null | undefined): boolean {
  return format != null && format !== 'cbz';
}

/**
 * Highlights/notes require selectable text; CBZ image pages cannot carry text
 * highlights.
 */
export function supportsAnnotations(format: BookFormat | null | undefined): boolean {
  return format != null && format !== 'cbz';
}

/** TXT has no headings/TOC; CBZ exposes its image pages as the TOC. */
export function supportsToc(format: BookFormat | null | undefined): boolean {
  return format != null && format !== 'txt';
}

/** CBZ is fixed-layout (one image page at a time); other formats reflow. */
export function supportsReflow(format: BookFormat | null | undefined): boolean {
  return format != null && format !== 'cbz';
}

export function supportsCover(format: BookFormat): boolean {
  return (
    format === 'epub' ||
    format === 'mobi' ||
    format === 'azw3' ||
    format === 'fb2' ||
    format === 'cbz'
  );
}

export function supportsAuthor(format: BookFormat): boolean {
  return format === 'epub' || format === 'mobi' || format === 'azw3' || format === 'fb2';
}
