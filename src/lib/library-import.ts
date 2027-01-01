import { invoke } from '@tauri-apps/api/core';
import type { BookFormat } from '../types';
import {
  coverFileName,
  generateUuidV4,
  resolveBookAuthor,
  resolveBookTitle,
  sniffImageMediaType,
  supportsCover,
  type LibraryBook,
} from './library';

export interface BookMetaSource {
  metadata?: unknown;
  getCover?: () => Promise<{ size: number; type: string; arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

export interface RegisterBookArgs {
  path: string;
  format: BookFormat;
  epubBook?: BookMetaSource | null;
  markdownSource?: string;
  now?: string;
  /** Called when writing the extracted cover fails (the book still imports). */
  onCoverError?: (error: unknown) => void;
}

interface BookInput {
  id: string;
  title: string;
  author: string;
  filePath: string;
  format: BookFormat;
  coverPath: string | null;
  addedAt: string;
  lastOpenedAt: string | null;
}

/**
 * Imports a book into the library (or updates the existing row for the same
 * file path) and marks it as opened. Metadata and covers come from foliate-js
 * for EPUB, MOBI, AZW3, FB2 and CBZ; Markdown title comes from the first H1
 * and TXT title from the first non-empty line.
 */
export async function registerBookInLibrary(args: RegisterBookArgs): Promise<LibraryBook> {
  const id = generateUuidV4();
  const now = args.now ?? new Date().toISOString();
  const metadata = (args.epubBook?.metadata ?? {}) as Record<string, unknown>;

  const title = resolveBookTitle({
    filePath: args.path,
    format: args.format,
    epubTitle: metadata.title,
    markdownSource: args.markdownSource,
  });
  const author = resolveBookAuthor(args.format, metadata.author);

  let coverPath: string | null = null;
  if (supportsCover(args.format) && args.epubBook?.getCover) {
    try {
      const cover = await args.epubBook.getCover();
      if (cover && cover.size > 0) {
        const bytes = new Uint8Array(await cover.arrayBuffer());
        // MOBI/CBZ adapters return untyped cover Blobs; sniff the bytes so the
        // saved file extension matches the actual image format.
        const fileName = coverFileName(id, sniffImageMediaType(bytes) ?? cover.type);
        coverPath = await invoke<string>('save_cover', {
          fileName,
          data: Array.from(bytes),
        });
      }
    } catch (error) {
      console.warn('Could not save book cover', error);
      args.onCoverError?.(error);
    }
  }

  const book: BookInput = {
    id,
    title,
    author,
    filePath: args.path,
    format: args.format,
    coverPath,
    addedAt: now,
    lastOpenedAt: now,
  };
  const record = await invoke<LibraryBook>('import_book', { book });
  await invoke('mark_book_opened', { id: record.id, openedAt: now });
  return { ...record, lastOpenedAt: now, exists: true };
}
