import type { Book, BookFormat } from '../types';

/** A library row plus whether its file still exists on disk. */
export interface LibraryBook extends Book {
  exists: boolean;
}

/**
 * Extracts plain text from foliate-js metadata values. Values can be strings,
 * arrays, `{ name, ... }` objects or language maps like `{ en: 'Title' }`.
 */
export function metaText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((entry) => metaText(entry))
      .filter(Boolean)
      .join(', ');
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('name' in record) {
      const name = metaText(record.name);
      if (name) return name;
    }
    for (const entry of Object.values(record)) {
      const text = metaText(entry);
      if (text) return text;
    }
  }
  return '';
}

/** File name without its directory or last extension. */
export function fallbackTitleFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  const name = parts[parts.length - 1] || filePath;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return base || name;
}

/** First ATX H1 outside fenced code blocks, or null. */
export function firstMarkdownH1(source: string): string | null {
  const withoutFences = source.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
  const match = withoutFences.match(/^#[ \t]+(.+?)[ \t]*#*[ \t]*$/m);
  const title = match?.[1]?.trim();
  return title ? title : null;
}

export function resolveBookTitle(input: {
  filePath: string;
  format: BookFormat;
  epubTitle?: unknown;
  markdownSource?: string;
}): string {
  if (input.format === 'md') {
    return firstMarkdownH1(input.markdownSource ?? '') || fallbackTitleFromPath(input.filePath);
  }
  return metaText(input.epubTitle) || fallbackTitleFromPath(input.filePath);
}

export function resolveBookAuthor(format: BookFormat, epubAuthor?: unknown): string {
  if (format !== 'epub') return '';
  return metaText(epubAuthor);
}

const COVER_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

export function coverExtensionFor(mediaType: string | undefined): string {
  if (!mediaType) return 'jpg';
  const normalized = mediaType.split(';')[0].trim().toLowerCase();
  return COVER_EXTENSIONS[normalized] ?? 'jpg';
}

export function coverFileName(bookId: string, mediaType: string | undefined): string {
  const safeId = bookId.replace(/[^A-Za-z0-9_-]/g, '');
  return `cover-${safeId}.${coverExtensionFor(mediaType)}`;
}

/** RFC 4122 UUID v4; uses crypto.randomUUID when present. */
export function generateUuidV4(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
    .slice(6, 8)
    .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

/** Lets the user pick a replacement path for a book, then updates it. */
export async function relinkBookPath(
  bookId: string,
  options: {
    pick: () => Promise<string | null>;
    update: (id: string, filePath: string) => Promise<LibraryBook>;
  },
): Promise<LibraryBook | null> {
  const filePath = await options.pick();
  if (!filePath) return null;
  return options.update(bookId, filePath);
}
