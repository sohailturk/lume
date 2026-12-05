import { beforeEach, describe, expect, it, vi } from 'vitest';

const openMock = vi.fn();

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => openMock(...args),
}));

import { EPUB_DIALOG_FILTERS, pickEpubFile } from './file-picker';

describe('EPUB file picker', () => {
  beforeEach(() => {
    openMock.mockReset();
  });

  it('opens a single-file dialog filtered to .epub files', async () => {
    openMock.mockResolvedValue('C:\\books\\sample-code.epub');
    const result = await pickEpubFile();
    expect(result).toBe('C:\\books\\sample-code.epub');
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith({
      title: 'Open EPUB',
      multiple: false,
      directory: false,
      filters: [{ name: 'EPUB', extensions: ['epub'] }],
    });
    expect(EPUB_DIALOG_FILTERS).toEqual([{ name: 'EPUB', extensions: ['epub'] }]);
  });

  it('returns null when the dialog is cancelled', async () => {
    openMock.mockResolvedValue(null);
    await expect(pickEpubFile()).resolves.toBeNull();
  });

  it('returns null when the dialog returns multiple paths', async () => {
    openMock.mockResolvedValue(['a.epub', 'b.epub']);
    await expect(pickEpubFile()).resolves.toBeNull();
  });

  it('propagates dialog errors so the UI can show a toast', async () => {
    openMock.mockRejectedValue(new Error('dialog unavailable'));
    await expect(pickEpubFile()).rejects.toThrow('dialog unavailable');
  });
});
