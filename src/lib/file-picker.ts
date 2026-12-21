import { open } from '@tauri-apps/plugin-dialog';
import { consumeE2eOpenPath } from './e2e-bridge';

export const BOOK_DIALOG_FILTERS = [
  { name: 'EPUB and Markdown', extensions: ['epub', 'md'] },
];

/**
 * Opens the native file picker filtered to `.epub` and `.md` files and
 * resolves to the selected absolute path, or null when the user cancels.
 */
export async function pickBookFile(): Promise<string | null> {
  const injected = consumeE2eOpenPath();
  if (injected) return injected;
  const selected = await open({
    title: 'Open Book',
    multiple: false,
    directory: false,
    filters: BOOK_DIALOG_FILTERS,
  });
  return typeof selected === 'string' ? selected : null;
}
