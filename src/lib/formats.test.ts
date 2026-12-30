import { describe, expect, it } from 'vitest';
import {
  BOOK_FORMATS,
  BOOK_FORMAT_EXTENSIONS,
  BOOK_FORMAT_LABELS,
  formatBadge,
  isBookFormat,
  isSurfaceFormat,
  supportsAnnotations,
  supportsAuthor,
  supportsCover,
  supportsReflow,
  supportsTextSearch,
  supportsToc,
} from './formats';

describe('book format capabilities', () => {
  it('knows all supported formats, labels, and extensions', () => {
    expect(BOOK_FORMATS).toEqual(['epub', 'md', 'mobi', 'azw3', 'fb2', 'cbz', 'txt']);
    expect(BOOK_FORMAT_LABELS).toEqual({
      epub: 'EPUB',
      md: 'MD',
      mobi: 'MOBI',
      azw3: 'AZW3',
      fb2: 'FB2',
      cbz: 'CBZ',
      txt: 'TXT',
    });
    for (const format of BOOK_FORMATS) {
      expect(BOOK_FORMAT_EXTENSIONS[format]).toBe(format);
      expect(isBookFormat(format)).toBe(true);
      expect(formatBadge(format)).toBe(BOOK_FORMAT_LABELS[format]);
    }
    expect(isBookFormat('pdf')).toBe(false);
    expect(isBookFormat(null)).toBe(false);
    expect(formatBadge('pdf')).toBe('PDF');
  });

  it('renders Markdown and TXT in the surface; other formats use foliate', () => {
    expect(isSurfaceFormat('md')).toBe(true);
    expect(isSurfaceFormat('txt')).toBe(true);
    expect(isSurfaceFormat('epub')).toBe(false);
    expect(isSurfaceFormat('mobi')).toBe(false);
    expect(isSurfaceFormat('cbz')).toBe(false);
  });

  it('disables text search, annotations and reflow only for CBZ', () => {
    for (const format of BOOK_FORMATS) {
      const isCbz = format === 'cbz';
      expect(supportsTextSearch(format), `search ${format}`).toBe(!isCbz);
      expect(supportsAnnotations(format), `annotations ${format}`).toBe(!isCbz);
      expect(supportsReflow(format), `reflow ${format}`).toBe(!isCbz);
    }
    expect(supportsTextSearch(null)).toBe(false);
    expect(supportsAnnotations(undefined)).toBe(false);
    expect(supportsReflow(null)).toBe(false);
  });

  it('has no TOC only for TXT', () => {
    for (const format of BOOK_FORMATS) {
      expect(supportsToc(format), `toc ${format}`).toBe(format !== 'txt');
    }
    expect(supportsToc(null)).toBe(false);
  });

  it('extracts covers for foliate formats but not Markdown or TXT', () => {
    expect(supportsCover('epub')).toBe(true);
    expect(supportsCover('mobi')).toBe(true);
    expect(supportsCover('azw3')).toBe(true);
    expect(supportsCover('fb2')).toBe(true);
    expect(supportsCover('cbz')).toBe(true);
    expect(supportsCover('md')).toBe(false);
    expect(supportsCover('txt')).toBe(false);
  });

  it('reads authors for EPUB, MOBI, AZW3 and FB2 only', () => {
    expect(supportsAuthor('epub')).toBe(true);
    expect(supportsAuthor('mobi')).toBe(true);
    expect(supportsAuthor('azw3')).toBe(true);
    expect(supportsAuthor('fb2')).toBe(true);
    expect(supportsAuthor('cbz')).toBe(false);
    expect(supportsAuthor('md')).toBe(false);
    expect(supportsAuthor('txt')).toBe(false);
  });
});
