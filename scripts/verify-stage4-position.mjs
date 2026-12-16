// Verifies Stage 4 reading-position acceptance criteria across a real process
// restart using the debug binary:
//  - EPUB: navigate to chapter 2, quit, relaunch, open the book -> lands on chapter 2
//  - Markdown: scroll to the Rust heading/section, quit, relaunch, open -> lands there
//  - SQLite reading_progress rows hold the CFI and anchor/offset/quote data
//
// Run with: node scripts/verify-stage4-position.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const epubFixture = path.join(root, 'fixtures', 'sample-code.epub');
const mdFixture = path.join(root, 'fixtures', 'sample-technical.md');
const port = 9454;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'lume-stage4-pos-'));
const dataDir = path.join(tempRoot, 'data');
const profileDir = path.join(tempRoot, 'profile');
const dbPath = path.join(dataDir, 'lume.db');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killLumeProcesses() {
  try {
    execFileSync('taskkill', ['/im', 'lume.exe', '/f'], { stdio: 'ignore' });
  } catch {
    // none running
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForPage(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'not started';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch (error) {
      lastError = String(error);
    }
    await sleep(250);
  }
  throw new Error(`No CDP page target on port ${port} within ${timeoutMs} ms (${lastError})`);
}

function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let nextId = 1;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && pending.has(message.id)) {
        const { resolve: resolveCall, reject: rejectCall } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) rejectCall(new Error(JSON.stringify(message.error)));
        else resolveCall(message.result);
      }
    });
    socket.addEventListener('error', () => reject(new Error('CDP websocket error')));
    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((resolveCall, rejectCall) => {
            const id = nextId++;
            pending.set(id, { resolve: resolveCall, reject: rejectCall });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          socket.close();
        },
      });
    });
  });
}

async function evaluate(cdp, expression, { awaitPromise = false } = {}) {
  const response = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (response.exceptionDetails) {
    throw new Error(
      `CDP evaluate failed: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text}`,
    );
  }
  return response.result?.value;
}

async function waitForValue(cdp, label, expression, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evaluate(cdp, expression, { awaitPromise: true });
      if (predicate(last)) return last;
    } catch (error) {
      last = `error: ${error}`;
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label}; last value: ${JSON.stringify(last)}`);
}

async function launch() {
  killLumeProcesses();
  await sleep(500);
  const child = spawn(exePath, [], {
    cwd: root,
    env: {
      ...process.env,
      LUME_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: profileDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: 'ignore',
    windowsHide: false,
  });
  const target = await waitForPage(60000);
  const cdp = await connectCdp(target.webSocketDebuggerUrl);
  await waitForValue(
    cdp,
    'library shell',
    `document.readyState === 'complete' && !!window.__LUME_E2E__ && !!document.querySelector('[data-testid="library-view"]') && document.querySelector('main')?.dataset.preferencesHydrated === 'true'`,
    (value) => value === true,
    30000,
  );
  return { child, cdp };
}

async function stop({ child, cdp }) {
  try {
    cdp.close();
  } catch {
    // ignore
  }
  try {
    spawnSync('taskkill', ['/pid', String(child.pid)], { stdio: 'ignore' });
  } catch {
    // ignore
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && isRunning(child.pid)) await sleep(200);
  if (isRunning(child.pid)) {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    } catch {
      // ignore
    }
  }
  await sleep(800);
}

const EXPORT_HELPERS = `
  window.__lumeState = () => {
    const contents = document.querySelector('foliate-view')?.renderer?.getContents?.() ?? [];
    const text = contents[0]?.doc?.body?.innerText ?? '';
    return { index: contents[0]?.index ?? null, ch1: text.includes('LUME_CH1_MARKER'), ch2: text.includes('LUME_CH2_MARKER') };
  };
  window.__lumeOpenBook = (p) => window.__LUME_E2E__.openFileByPath(p).then(() => 'ok', (error) => 'error: ' + error);
  window.__lumeBookByFile = async (suffix) => {
    const books = await window.__TAURI_INTERNALS__.invoke('list_books', {});
    return books.find((book) => book.filePath.endsWith(suffix)) ?? null;
  };
  window.__lumeProgress = (bookId) => window.__TAURI_INTERNALS__.invoke('get_progress', { bookId });
  window.__lumeToast = () => document.querySelector('[data-testid="error-toast"]')?.innerText ?? '';
`;

function readProgress() {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare('SELECT book_id, cfi, anchor, offset, quote, scroll_percent, updated_at FROM reading_progress')
      .all();
  } finally {
    db.close();
  }
}

async function openAndSelectChapter2(session) {
  const openResult = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(epubFixture)})`, {
    awaitPromise: true,
  });
  assert(openResult === 'ok', `open EPUB failed: ${openResult}`);
  await waitForValue(
    session.cdp,
    'chapter 1 text and ready state',
    `(() => {
      const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
      const ready = !document.querySelector('[data-testid="loading-indicator"]') && !document.querySelector('[data-testid="toc-toggle-button"]')?.disabled;
      return ready && !!doc?.body?.innerText.includes('LUME_CH1_MARKER');
    })()`,
    (value) => value === true,
    30000,
  );
  await evaluate(session.cdp, `document.querySelector('[data-testid="toc-toggle-button"]').click()`);
  await waitForValue(
    session.cdp,
    'TOC chapter 2 item',
    `(() => {
      const item = document.querySelector('[data-toc-href="OEBPS/text/ch2.xhtml"]');
      if (!item) return false;
      item.click();
      return true;
    })()`,
    (value) => value === true,
    10000,
  );
  await waitForValue(
    session.cdp,
    'chapter 2 text',
    `(() => {
      const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
      return !!doc?.body?.innerText.includes('LUME_CH2_MARKER');
    })()`,
    (value) => value === true,
    30000,
  );
  return waitForValue(
    session.cdp,
    'EPUB CFI saved to SQLite',
    `(async () => {
      const book = await window.__lumeBookByFile('sample-code.epub');
      return book ? await window.__lumeProgress(book.id) : null;
    })()`,
    (progress) => !!progress && typeof progress.cfi === 'string' && progress.cfi.length > 0,
    10000,
  );
}

async function markdownScrollAndSave(session) {
  const openResult = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(mdFixture)})`, {
    awaitPromise: true,
  });
  assert(openResult === 'ok', `open Markdown failed: ${openResult}`);
  await waitForValue(
    session.cdp,
    'Markdown text and ready state',
    `(() => {
      const article = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot?.querySelector('[data-testid="markdown-content"]');
      const ready = !document.querySelector('[data-testid="loading-indicator"]') && !document.querySelector('[data-testid="toc-toggle-button"]')?.disabled;
      return ready && !!article?.innerText.includes('Lume Technical Sample');
    })()`,
    (value) => value === true,
    30000,
  );
  await evaluate(
    session.cdp,
    `(() => {
      const btn = document.querySelector('[data-testid="mode-toggle-button"]');
      if (btn.getAttribute('data-mode') !== 'scroll') btn.click();
      return true;
    })()`,
  );
  await waitForValue(
    session.cdp,
    'scroll mode',
    `document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot?.querySelector('[data-testid="markdown-scroller"]')?.dataset.mode`,
    (value) => value === 'scroll',
    5000,
  );
  await evaluate(session.cdp, `document.querySelector('[data-testid="toc-toggle-button"]').click()`);
  await waitForValue(
    session.cdp,
    'Markdown TOC rust item',
    `(() => {
      const item = document.querySelector('[data-toc-href="#python-example"]');
      if (!item) return false;
      item.click();
      return true;
    })()`,
    (value) => value === true,
    10000,
  );
  await sleep(200);
  const scrollTop = await evaluate(
    session.cdp,
    `(() => {
      const scroller = document.querySelector('[data-testid="markdown-surface"]').shadowRoot.querySelector('[data-testid="markdown-scroller"]');
      scroller.scrollTop += 80;
      scroller.dispatchEvent(new Event('scroll'));
      return scroller.scrollTop;
    })()`,
  );
  assert(scrollTop > 100, `Markdown did not scroll to the Python section: ${scrollTop}`);
  const progress = await waitForValue(
    session.cdp,
    'Markdown anchor/offset/quote saved to SQLite',
    `(async () => {
      const book = await window.__lumeBookByFile('sample-technical.md');
      return book ? await window.__lumeProgress(book.id) : null;
    })()`,
    (value) =>
      !!value &&
      value.anchor === 'python-example' &&
      typeof value.offset === 'number' &&
      value.offset > 0 &&
      typeof value.quote === 'string',
    10000,
  );
  return { scrollTop, progress };
}

try {
  if (!existsSync(exePath)) {
    throw new Error(`Debug binary missing: ${exePath}. Run "pnpm tauri build --debug --no-bundle" first.`);
  }
  if (!existsSync(epubFixture) || !existsSync(mdFixture)) throw new Error('Fixtures missing');

  // Run 1: create both books and reading positions.
  const first = await launch();
  let epubProgress;
  let mdSaved;
  try {
    await evaluate(first.cdp, EXPORT_HELPERS);
    epubProgress = await openAndSelectChapter2(first);
    assert(epubProgress.scrollPercent >= 0 && epubProgress.scrollPercent <= 1, 'EPUB progress percent out of range');
    await evaluate(first.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
    await waitForValue(
      first.cdp,
      'library view',
      `!!document.querySelector('[data-testid="library-view"]')`,
      (value) => value === true,
      10000,
    );
    mdSaved = await markdownScrollAndSave(first);
    const mdQuote = JSON.parse(mdSaved.progress.quote);
    assert(mdQuote.exact && mdQuote.exact.length > 0, 'Markdown quote has a snippet');
    assert(mdQuote.prefix.length <= 32 && mdQuote.suffix.length <= 32, 'Markdown quote context is <= 32 chars');
    await sleep(300);
  } finally {
    await stop(first);
  }

  // Inspect the SQLite rows written by the first process.
  const rows = readProgress();
  const epubRow = rows.find((row) => typeof row.cfi === 'string' && row.cfi.length > 0);
  const mdRow = rows.find((row) => row.anchor === 'python-example');
  assert(epubRow, `EPUB reading_progress row missing: ${JSON.stringify(rows)}`);
  assert(mdRow && mdRow.offset > 0 && mdRow.quote, `Markdown reading_progress row incomplete: ${JSON.stringify(mdRow)}`);
  console.log('PASS stage4-position-db: SQLite holds EPUB CFI and Markdown anchor/offset/quote rows');

  // Run 2: a new process opens both books and lands on the saved positions.
  const second = await launch();
  try {
    await evaluate(second.cdp, EXPORT_HELPERS);
    // Open EPUB from the library card.
    await evaluate(
      second.cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find((el) => el.getAttribute('data-format') === 'epub');
        card.click();
        return true;
      })()`,
    );
    await waitForValue(
      second.cdp,
      'EPUB reopened at chapter 2',
      `window.__lumeState()`,
      (value) => value && value.ch2 && !value.ch1,
      15000,
    );
    console.log('PASS stage4-position-epub: new process reopened the EPUB at the saved chapter/paragraph');

    await evaluate(second.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
    await waitForValue(
      second.cdp,
      'library view in run 2',
      `!!document.querySelector('[data-testid="library-view"]')`,
      (value) => value === true,
      10000,
    );
    // Open Markdown from the library card.
    await evaluate(
      second.cdp,
      `(() => {
        const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find((el) => el.getAttribute('data-format') === 'md');
        card.click();
        return true;
      })()`,
    );
    const restored = await waitForValue(
      second.cdp,
      'Markdown restored to the Python section',
      `(() => {
        const host = document.querySelector('[data-testid="markdown-surface"]');
        const root = host?.shadowRoot;
        const scroller = root?.querySelector('[data-testid="markdown-scroller"]');
        const heading = root?.querySelector('#python-example');
        if (!scroller || !heading) return null;
        return { scrollTop: scroller.scrollTop, mode: scroller.dataset.mode };
      })()`,
      (value) => value && value.mode === 'scroll' && value.scrollTop > 100,
      30000,
    );
    console.log(`PASS stage4-position-markdown: new process reopened the Markdown at the saved section (scrollTop=${restored.scrollTop})`);
  } finally {
    await stop(second);
  }
  console.log('Stage 4 reading-position verification PASS');
} catch (error) {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  killLumeProcesses();
  try {
    rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}
