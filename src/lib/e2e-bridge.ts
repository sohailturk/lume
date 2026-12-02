import { invoke } from '@tauri-apps/api/core';

export interface E2eBridge {
  openFileByPath: (path: string) => Promise<string>;
}

declare global {
  interface Window {
    __LUME_E2E__?: E2eBridge;
  }
}

export function installE2eBridge(): void {
  window.__LUME_E2E__ = {
    openFileByPath: (path) => invoke<string>('e2e_open_file_by_path', { path }),
  };
}
