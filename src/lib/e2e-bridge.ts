import { invoke } from '@tauri-apps/api/core';

export interface E2eBridge {
  openFileByPath: (path: string) => Promise<string>;
}

export const OPEN_FILE_EVENT = 'lume:open-file';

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
  };
}
