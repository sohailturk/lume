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
      pageTitle: document.title,
      scriptRanSet: '__LUME_SCRIPT_RAN__' in window,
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

/** Finds a library book row by file name suffix. */
export async function findBook(fileName) {
  const books = await invokeFromPage('list_books', {});
  return books.find((book) => String(book.filePath).replace(/\\/g, '/').endsWith('/' + fileName)) ?? null;
}

export async function getProgressFor(bookId) {
  return invokeFromPage('get_progress', { bookId });
}

export async function waitForProgress(bookId, predicate, timeout = 10000) {
  let last = null;
  await browser.waitUntil(
    async () => {
      last = await getProgressFor(bookId);
      return !!last && predicate(last);
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `Timed out waiting for progress; last: ${JSON.stringify(last)}`,
    },
  );
  return last;
}

/** Opens the library card whose format matches, from the Library view. */
export async function openCardByFormat(format) {
  await browser.execute((wanted) => {
    const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find(
      (element) => element.getAttribute('data-format') === wanted,
    );
    if (!card) throw new Error(`No library card with format ${wanted}`);
    card.click();
  }, format);
}

/** Waits until a fixed-layout (CBZ) page image has loaded. */
export async function waitForFixedReady(timeout = 30000) {
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const view = document.querySelector('foliate-view');
        const contents = view?.renderer?.getContents?.() ?? [];
        const img = contents.map((c) => c.doc?.querySelector('img')).find(Boolean);
        const loading = document.querySelector('[data-testid="loading-indicator"]');
        return !!img && img.complete && img.naturalWidth > 0 && !loading;
      }),
    { timeout, interval: 100, timeoutMsg: 'Timed out waiting for a fixed-layout page image' },
  );
}

export async function fixedSnapshot() {
  return browser.execute(() => {
    const view = document.querySelector('foliate-view');
    const contents = view?.renderer?.getContents?.() ?? [];
    const imgs = contents.map((c) => c.doc?.querySelector('img')).filter(Boolean);
    const img = imgs[0] ?? null;
    const toast = document.querySelector('[data-testid="error-toast"]');
    return {
      fixed: view?.isFixedLayout ?? null,
      tocLabel: view?.lastLocation?.tocItem?.label ?? null,
      cfi: view?.lastLocation?.cfi ?? null,
      naturalWidth: img?.naturalWidth ?? 0,
      naturalHeight: img?.naturalHeight ?? 0,
      imageWidths: imgs.map((item) => item.naturalWidth),
      imgSrc: img?.src ?? null,
      frameCount: contents.length,
      toastVisible: !!toast,
      toastText: toast?.innerText ?? '',
      loadingVisible: !!document.querySelector('[data-testid="loading-indicator"]'),
    };
  });
}

/** Selects text inside the current foliate-js iframe and shows the highlight toolbar. */
export async function selectFoliateText(needle) {
  const result = await browser.execute((text) => {
    const view = document.querySelector('foliate-view');
    const contents = view?.renderer?.getContents?.() ?? [];
    for (const content of contents) {
      const doc = content?.doc;
      if (!doc) continue;
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const value = node.nodeValue ?? '';
        const index = value.indexOf(text);
        if (index >= 0) {
          const range = doc.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          const selection = doc.defaultView.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          doc.dispatchEvent(new Event('selectionchange'));
          doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return { ok: true, selected: range.toString() };
        }
        node = walker.nextNode();
      }
    }
    return { ok: false, reason: 'text not found' };
  }, needle);
  if (!result.ok) throw new Error(`Could not select foliate text: ${JSON.stringify(result)}`);
  return result.selected;
}

/** Selects text inside the Shadow DOM surface (Markdown/TXT) and shows the toolbar. */
export async function selectSurfaceText(needle) {
  const result = await browser.execute((text) => {
    const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
    const article = root?.querySelector('[data-testid="markdown-content"]');
    if (!root || !article) return { ok: false, reason: 'no markdown shadow root' };
    const doc = article.ownerDocument;
    const walker = doc.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue ?? '';
      const index = value.indexOf(text);
      if (index >= 0) {
        const range = doc.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + text.length);
        const shadowSelection = root.getSelection?.();
        const selection = shadowSelection ?? window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
        return { ok: true, selected: range.toString() };
      }
      node = walker.nextNode();
    }
    return { ok: false, reason: 'text not found' };
  }, needle);
  if (!result.ok) throw new Error(`Could not select surface text: ${JSON.stringify(result)}`);
  return result.selected;
}

export async function waitForAnnotationCount(bookId, count, timeout = 8000) {
  let annotations = [];
  await browser.waitUntil(
    async () => {
      annotations = await invokeFromPage('list_annotations', { bookId });
      return annotations.length === count;
    },
    {
      timeout,
      interval: 120,
      timeoutMsg: `Timed out waiting for ${count} annotation(s); got ${JSON.stringify(annotations)}`,
    },
  );
  return annotations;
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
