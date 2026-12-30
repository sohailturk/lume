import { open } from '@tauri-apps/plugin-dialog';
import { consumeE2eOpenPath } from './e2e-bridge';
import { BOOK_FORMATS, BOOK_FORMAT_EXTENSIONS } from './formats';

export const BOOK_DIALOG_FILTERS = [
  {
    name: 'Books',
    extensions: BOOK_FORMATS.map((format) => BOOK_FORMAT_EXTENSIONS[format]),
  },
];

/**
 * Opens the native file picker filtered to supported book formats and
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
