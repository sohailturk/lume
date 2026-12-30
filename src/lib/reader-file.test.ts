import { describe, expect, it } from 'vitest';
import { bookMimeType, decodeUtf8Text } from './reader-file';
import type { BookFormat } from '../types';

describe('reader file helpers', () => {
  it('maps each book format to a MIME type', () => {
    const expected: Record<BookFormat, string> = {
      epub: 'application/epub+zip',
      md: 'text/markdown',
      mobi: 'application/x-mobipocket-ebook',
      azw3: 'application/x-mobipocket-ebook',
      fb2: 'application/x-fictionbook+xml',
      cbz: 'application/vnd.comicbook+zip',
      txt: 'text/plain',
    };
    for (const [format, mime] of Object.entries(expected)) {
      expect(bookMimeType(format as BookFormat), format).toBe(mime);
    }
  });

  it('decodes UTF-8 and strips a BOM', () => {
    const bytes = new TextEncoder().encode('\uFEFFHello');
    expect(decodeUtf8Text(bytes.buffer as ArrayBuffer)).toBe('Hello');
  });
});
