import { invoke } from '@tauri-apps/api/core';
import { fileNameFromPath } from './navigation';

/** Reads book bytes through the Rust command (raw IPC response → ArrayBuffer). */
export async function readBookFile(path: string): Promise<ArrayBuffer> {
  const data = await invoke<ArrayBuffer | number[]>('read_book_file', { path });
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  }
  return new Uint8Array(data).buffer;
}

export async function createEpubFileFromPath(path: string): Promise<File> {
  const bytes = await readBookFile(path);
  return new File([bytes], fileNameFromPath(path), { type: 'application/epub+zip' });
}
