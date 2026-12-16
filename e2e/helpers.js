import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function fixturePath(name) {
  return path.join(rootDir, 'fixtures', name);
}

/** Opens a fixture through the debug-only bridge and asserts the bridge accepted it. */
export async function openFixture(name) {
  return openFilePath(fixturePath(name));
}

/** Opens an absolute path through the debug-only bridge. */
export async function openFilePath(filePath) {
  const name = path.basename(filePath);
  const result = await browser.execute((p) => {
    if (!window.__LUME_E2E__) return Promise.resolve({ ok: false, reason: 'bridge missing' });
    return window.__LUME_E2E__.openFileByPath(p).then(
      () => ({ ok: true }),
      (error) => ({ ok: false, reason: String(error) }),
    );
  }, filePath);
  if (!result.ok) throw new Error(`Failed to open ${name}: ${result.reason}`);
  return filePath;
}

/** Reads a preference from SQLite through the Tauri command (JSON-decoded). */
export async function storedPreference(key) {
  return browser.execute(async (k) => {
    if (!window.__TAURI_INTERNALS__) return null;
    const raw = await window.__TAURI_INTERNALS__.invoke('get_preference', { key: k });
    return raw == null ? null : JSON.parse(raw);
  }, key);
}

/** Clears saved reading progress for a fixture so a test starts at the top. */
export async function resetProgress(fileName) {
  await browser.execute(async (suffix) => {
    if (!window.__TAURI_INTERNALS__) return;
    // Let any debounced progress save from the previous test flush first,
    // otherwise it would overwrite this reset when the next book opens.
    await new Promise((resolve) => setTimeout(resolve, 650));
    const books = await window.__TAURI_INTERNALS__.invoke('list_books', {});
    const book = books.find((entry) => String(entry.filePath).replace(/\\/g, '/').endsWith('/' + suffix));
    if (!book) return;
    await window.__TAURI_INTERNALS__.invoke('save_progress', {
      progress: {
        bookId: book.id,
        cfi: null,
        anchor: null,
        offset: null,
        quote: null,
        scrollPercent: 0,
        updatedAt: new Date().toISOString(),
      },
    });
  }, fileName);
}

/** Invokes a Tauri command from the page. */
export async function invokeFromPage(command, args) {
  return browser.execute(
    async (cmd, cmdArgs) => window.__TAURI_INTERNALS__.invoke(cmd, cmdArgs),
    command,
    args,
  );
}

/** Clicks the reader's Library button and waits for the library view. */
export async function goToLibrary() {
  await $('[data-testid="library-button"]').click();
  await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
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

/** Snapshot of the Markdown Shadow DOM surface state. */
export async function markdownSnapshot() {
  return browser.execute(() => {
    const host = document.querySelector('[data-testid="markdown-surface"]');
    const root = host?.shadowRoot ?? null;
    const scroller = root?.querySelector('[data-testid="markdown-scroller"]') ?? null;
    const article = root?.querySelector('[data-testid="markdown-content"]') ?? null;
    const active = document.activeElement;
    const toast = document.querySelector('[data-testid="error-toast"]');
    const loading = document.querySelector('[data-testid="loading-indicator"]');
    return {
      surfaceExists: !!host,
      shadowExists: !!root,
      text: article?.innerText ?? '',
      mode: scroller?.dataset.mode ?? null,
      scrollTop: scroller?.scrollTop ?? 0,
      scrollLeft: scroller?.scrollLeft ?? 0,
      activeTestId: active?.getAttribute?.('data-testid') ?? null,
      loadingVisible: !!loading,
      toastVisible: !!toast,
      toastText: toast?.innerText ?? '',
      bookName: document.querySelector('[data-testid="book-name"]')?.textContent ?? null,
      tocOpen: !!document.querySelector('[data-testid="toc-drawer"]'),
      lightDomMarkdownCount: document.querySelectorAll('.lume-markdown').length,
      lightDomHeadingCount: document.querySelectorAll('h1, h2, h3').length,
    };
  });
}

export async function waitForMarkdownReady(timeout = 30000) {
  await browser.waitUntil(
    async () => {
      const snap = await markdownSnapshot();
      return snap.surfaceExists && snap.shadowExists && !snap.loadingVisible && snap.text.length > 0;
    },
    { timeout, interval: 100, timeoutMsg: 'Timed out waiting for Markdown surface to become ready' },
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
