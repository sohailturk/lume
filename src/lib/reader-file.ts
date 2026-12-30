import { invoke } from '@tauri-apps/api/core';
import type { BookFormat } from '../types';
import { fileNameFromPath } from './navigation';

/** Reads book bytes through the Rust command (raw IPC response -> ArrayBuffer). */
export async function readBookFile(path: string): Promise<ArrayBuffer> {
  const data = await invoke<ArrayBuffer | number[]>('read_book_file', { path });
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  }
  return new Uint8Array(data).buffer;
}

export function bookMimeType(format: BookFormat): string {
  switch (format) {
    case 'mobi':
    case 'azw3':
      return 'application/x-mobipocket-ebook';
    case 'fb2':
      return 'application/x-fictionbook+xml';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'md':
      return 'text/markdown';
    case 'txt':
      return 'text/plain';
    case 'epub':
    default:
      return 'application/epub+zip';
  }
}

/** Reads a book file and wraps its bytes as a named File with the format MIME. */
export async function createBookFileFromPath(path: string, format: BookFormat): Promise<File> {
  const bytes = await readBookFile(path);
  return new File([bytes], fileNameFromPath(path), { type: bookMimeType(format) });
}

export async function createEpubFileFromPath(path: string): Promise<File> {
  return createBookFileFromPath(path, 'epub');
}

/** Decodes UTF-8 book text, stripping an optional BOM. */
export function decodeUtf8Text(buffer: ArrayBuffer): string {
  return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
}

export async function readMarkdownTextFromPath(path: string): Promise<string> {
  const bytes = await readBookFile(path);
  return decodeUtf8Text(bytes);
}

/**
 * Reads a plain-text book. Rejects NUL bytes (binary data mislabeled as TXT)
 * so corrupt files surface a clear error instead of garbage content.
 */
export async function readPlainTextFromPath(path: string): Promise<string> {
  const text = decodeUtf8Text(await readBookFile(path));
  if (text.includes('\u0000')) throw new Error('Invalid TXT file');
  return text;
}
