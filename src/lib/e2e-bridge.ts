import { invoke } from '@tauri-apps/api/core';

export interface E2eBridge {
  openFileByPath: (path: string) => Promise<string>;
  setNextSavePath: (path: string | null) => void;
  setNextOpenPath: (path: string | null) => void;
}

export const OPEN_FILE_EVENT = 'lume:open-file';

let e2eSavePath: string | null = null;
let e2eOpenPath: string | null = null;

/** Test-only: queues a save path so export E2E can bypass the native dialog. */
export function setE2eSavePath(path: string | null): void {
  e2eSavePath = path;
}

export function consumeE2eSavePath(): string | null {
  const path = e2eSavePath;
  e2eSavePath = null;
  return path;
}

export function clearE2eSavePath(): void {
  e2eSavePath = null;
}

/** Test-only: queues an open path so Ctrl+O E2E can bypass the native dialog. */
export function setE2eOpenPath(path: string | null): void {
  e2eOpenPath = path;
}

export function consumeE2eOpenPath(): string | null {
  const path = e2eOpenPath;
  e2eOpenPath = null;
  return path;
}

export function clearE2eOpenPath(): void {
  e2eOpenPath = null;
}

declare global {
  interface Window {
    __LUME_E2E__?: E2eBridge;
  }
}

export function installE2eBridge(): void {
  window.__LUME_E2E__ = {
    openFileByPath: async (path) => {
      const validated = await invoke<string>('e2e_open_file_by_path', { path });
      window.dispatchEvent(
        new CustomEvent(OPEN_FILE_EVENT, { detail: { path: validated } }),
      );
      return validated;
    },
    setNextSavePath: (path) => {
      setE2eSavePath(path);
    },
    setNextOpenPath: (path) => {
      setE2eOpenPath(path);
    },
  };
}
