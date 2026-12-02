import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('debug-only open-file-by-path bridge', () => {
  it('is exposed in debug builds and validates paths', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lume-e2e-'));
    const file = path.join(dir, 'sample.md');
    const missing = path.join(dir, 'missing.md');
    writeFileSync(file, '# Sample\n');

    try {
      const opened = await browser.execute((filePath) => {
        if (!window.__LUME_E2E__) {
          return Promise.resolve({ ok: false, reason: 'bridge missing' });
        }
        return window.__LUME_E2E__.openFileByPath(filePath).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, reason: String(error) }),
        );
      }, file);
      assert.deepEqual(opened, { ok: true, value: file });

      const rejected = await browser.execute((filePath) => {
        if (!window.__LUME_E2E__) {
          return Promise.resolve({ ok: false, reason: 'bridge missing' });
        }
        return window.__LUME_E2E__.openFileByPath(filePath).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, reason: String(error) }),
        );
      }, missing);
      assert.equal(rejected.ok, false);
      assert.match(rejected.reason, /Cannot open file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
