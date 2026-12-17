import { beforeEach, describe, expect, it, vi } from 'vitest';

const saveMock = vi.fn();
const invokeMock = vi.fn();

vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: (...args: unknown[]) => saveMock(...args),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { EXPORT_DIALOG_FILTERS, pickExportPath, writeExportFile } from './export-file';
import { clearE2eSavePath, setE2eSavePath } from './e2e-bridge';

describe('Markdown export save dialog and writer', () => {
  beforeEach(() => {
    saveMock.mockReset();
    invokeMock.mockReset();
    clearE2eSavePath();
  });

  it('opens a save dialog filtered to .md with the suggested file name', async () => {
    saveMock.mockResolvedValue('C:\\exports\\Highlights - Sample Code.md');
    const result = await pickExportPath('Highlights - Sample Code.md');
    expect(result).toBe('C:\\exports\\Highlights - Sample Code.md');
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenCalledWith({
      title: 'Export Highlights',
      defaultPath: 'Highlights - Sample Code.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    expect(EXPORT_DIALOG_FILTERS).toEqual([{ name: 'Markdown', extensions: ['md'] }]);
  });

  it('returns null when the save dialog is cancelled', async () => {
    saveMock.mockResolvedValue(null);
    await expect(pickExportPath('Highlights.md')).resolves.toBeNull();
  });

  it('propagates save dialog errors so the UI can show a toast', async () => {
    saveMock.mockRejectedValue(new Error('dialog unavailable'));
    await expect(pickExportPath('Highlights.md')).rejects.toThrow('dialog unavailable');
  });

  it('uses an injected E2E save path once instead of the native dialog', async () => {
    setE2eSavePath('C:\\temp\\export.md');
    await expect(pickExportPath('Highlights.md')).resolves.toBe('C:\\temp\\export.md');
    expect(saveMock).not.toHaveBeenCalled();
    // Consumed after one use; next call hits the dialog mock.
    saveMock.mockResolvedValue('C:\\dialog\\export.md');
    await expect(pickExportPath('Highlights.md')).resolves.toBe('C:\\dialog\\export.md');
    expect(saveMock).toHaveBeenCalledTimes(1);
  });

  it('writes the contents through the Rust command', async () => {
    invokeMock.mockResolvedValue(undefined);
    await writeExportFile('C:\\exports\\out.md', '# Highlights — Sample\n');
    expect(invokeMock).toHaveBeenCalledWith('write_export_file', {
      path: 'C:\\exports\\out.md',
      contents: '# Highlights — Sample\n',
    });
  });
});
