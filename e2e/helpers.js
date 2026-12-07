import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function fixturePath(name) {
  return path.join(rootDir, 'fixtures', name);
}

/** Opens a fixture through the debug-only bridge and asserts the bridge accepted it. */
export async function openFixture(name) {
  const filePath = fixturePath(name);
  const result = await browser.execute((p) => {
    if (!window.__LUME_E2E__) return Promise.resolve({ ok: false, reason: 'bridge missing' });
    return window.__LUME_E2E__.openFileByPath(p).then(
      () => ({ ok: true }),
      (error) => ({ ok: false, reason: String(error) }),
    );
  }, filePath);
  if (!result.ok) throw new Error(`Failed to open fixture ${name}: ${result.reason}`);
  return filePath;
}

/** Snapshot of the reader's DOM state, including the loaded EPUB iframe document. */
export async function readerSnapshot() {
  return browser.execute(() => {
    const view = document.querySelector('foliate-view');
    const renderer = view?.renderer ?? null;
    let contents = [];
    try {
      contents = renderer?.getContents?.() ?? [];
    } catch {
      contents = [];
    }
    const current = contents[0] ?? null;
    const doc = current?.doc ?? null;
    const active = document.activeElement;
    const toast = document.querySelector('[data-testid="error-toast"]');
    const loading = document.querySelector('[data-testid="loading-indicator"]');
    return {
      viewExists: !!view,
      rendererFlow: renderer?.getAttribute?.('flow') ?? null,
      rendererPage: renderer?.page ?? null,
      rendererPages: renderer?.pages ?? null,
      index: current?.index ?? null,
      text: doc?.body?.innerText ?? '',
      htmlTitle: doc?.title ?? null,
      scriptTarget: doc?.getElementById?.('script-target')?.textContent ?? null,
      activeTestId: active?.getAttribute?.('data-testid') ?? null,
      activeTag: active?.tagName ?? null,
      loadingVisible: !!loading,
      toastVisible: !!toast,
      toastText: toast?.innerText ?? '',
      pageTitle: document.title,
      scriptRanSet: '__LUME_SCRIPT_RAN__' in window,
      scriptRanValue: window.__LUME_SCRIPT_RAN__ ?? null,
      tocOpen: !!document.querySelector('[data-testid="toc-drawer"]'),
    };
  });
}

export async function waitForText(needle, timeout = 20000) {
  await browser.waitUntil(
    async () => (await readerSnapshot()).text.includes(needle),
    {
      timeout,
      interval: 100,
      timeoutMsg: `Timed out waiting for reader text containing "${needle}"`,
    },
  );
}

export async function waitForTextGone(needle, timeout = 10000) {
  await browser.waitUntil(
    async () => !(await readerSnapshot()).text.includes(needle),
    {
      timeout,
      interval: 100,
      timeoutMsg: `Timed out waiting for reader text to drop "${needle}"`,
    },
  );
}

export async function waitForToast(timeout = 20000) {
  await browser.waitUntil(
    async () => (await readerSnapshot()).toastVisible,
    { timeout, interval: 100, timeoutMsg: 'Timed out waiting for the error toast' },
  );
  return readerSnapshot();
}

export async function waitForReady(timeout = 30000) {
  await browser.waitUntil(
    async () => {
      const snap = await readerSnapshot();
      return !!snap.viewExists && !snap.loadingVisible && snap.text.length > 0;
    },
    { timeout, interval: 100, timeoutMsg: 'Timed out waiting for the reader to become ready' },
  );
}

/** Make sure the next chapter navigation test starts in paginated mode. */
export async function ensurePaginatedMode() {
  const button = await $('[data-testid="mode-toggle-button"]');
  const mode = await button.getAttribute('data-mode');
  if (mode !== 'paginated') {
    await button.click();
    await browser.waitUntil(
      async () => (await button.getAttribute('data-mode')) === 'paginated',
      { timeout: 5000, timeoutMsg: 'Could not switch back to paginated mode' },
    );
  }
}
