import { beforeEach, describe, expect, it, vi } from 'vitest';

const openMock = vi.fn();

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => openMock(...args),
}));

import { BOOK_DIALOG_FILTERS, pickBookFile } from './file-picker';

describe('Book file picker', () => {
  beforeEach(() => {
    openMock.mockReset();
  });

  it('opens a single-file dialog accepting every supported book format', async () => {
    openMock.mockResolvedValue('C:\\books\\sample-code.epub');
    const result = await pickBookFile();
    expect(result).toBe('C:\\books\\sample-code.epub');
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith({
      title: 'Open Book',
      multiple: false,
      directory: false,
      filters: [
        {
          name: 'Books',
          extensions: ['epub', 'md', 'mobi', 'azw3', 'fb2', 'cbz', 'txt'],
        },
      ],
    });
    expect(BOOK_DIALOG_FILTERS).toEqual([
      {
        name: 'Books',
        extensions: ['epub', 'md', 'mobi', 'azw3', 'fb2', 'cbz', 'txt'],
      },
    ]);
  });

  it('returns a selected Markdown path', async () => {
    openMock.mockResolvedValue('C:\\books\\sample-technical.md');
    await expect(pickBookFile()).resolves.toBe('C:\\books\\sample-technical.md');
  });

  it('returns null when the dialog is cancelled', async () => {
    openMock.mockResolvedValue(null);
    await expect(pickBookFile()).resolves.toBeNull();
  });

  it('returns null when the dialog returns multiple paths', async () => {
    openMock.mockResolvedValue(['a.epub', 'b.md']);
    await expect(pickBookFile()).resolves.toBeNull();
  });

  it('propagates dialog errors so the UI can show a toast', async () => {
    openMock.mockRejectedValue(new Error('dialog unavailable'));
    await expect(pickBookFile()).rejects.toThrow('dialog unavailable');
  });
});
