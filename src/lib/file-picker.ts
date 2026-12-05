import { open } from '@tauri-apps/plugin-dialog';

export const EPUB_DIALOG_FILTERS = [{ name: 'EPUB', extensions: ['epub'] }];

/**
 * Opens the native file picker filtered to `.epub` files and resolves to the
 * selected absolute path, or null when the user cancels.
 */
export async function pickEpubFile(): Promise<string | null> {
  const selected = await open({
    title: 'Open EPUB',
    multiple: false,
    directory: false,
    filters: EPUB_DIALOG_FILTERS,
  });
  return typeof selected === 'string' ? selected : null;
}
