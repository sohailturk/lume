import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { consumeE2eSavePath } from './e2e-bridge';

export const EXPORT_DIALOG_FILTERS = [
  { name: 'Markdown', extensions: ['md'] },
];

/**
 * Shows the native save dialog for a Markdown export. In debug E2E runs the
 * bridge can inject a path so the rest of the export flow stays identical.
 */
export async function pickExportPath(defaultFileName: string): Promise<string | null> {
  const injected = consumeE2eSavePath();
  if (injected) return injected;
  const selected = await save({
    title: 'Export Highlights',
    defaultPath: defaultFileName,
    filters: EXPORT_DIALOG_FILTERS,
  });
  return typeof selected === 'string' && selected.length > 0 ? selected : null;
}

/** Writes UTF-8 Markdown text through the Rust command with typed errors. */
export async function writeExportFile(path: string, contents: string): Promise<void> {
  await invoke('write_export_file', { path, contents });
}
