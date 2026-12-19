// Verifies Stage 4 library/SQLite acceptance criteria with the debug binary:
//  - Stage 2 localStorage preferences migrate into SQLite once and localStorage is cleared
//  - the DB file is inspected directly with node:sqlite (tables, rows, schema version)
//  - importing sample-code.epub and sample-technical.md creates library rows
//  - a brand-new lume.exe process restores the library from SQLite
//  - deleting a book cascades and removes its reading_progress row
//
// Run with: node scripts/verify-stage4.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const epubFixture = path.join(root, 'fixtures', 'sample-code.epub');
const mdFixture = path.join(root, 'fixtures', 'sample-technical.md');
const port = 9453;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'lume-stage4-'));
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
  window.__lumeOpenBook = (p) => window.__LUME_E2E__.openFileByPath(p).then(() => 'ok', (error) => 'error: ' + error);
  window.__lumeStored = async (key) => {
    const raw = await window.__TAURI_INTERNALS__.invoke('get_preference', { key });
    return raw == null ? null : JSON.parse(raw);
  };
  window.__lumeCards = () => Array.from(document.querySelectorAll('[data-testid="library-book"]')).map((el) => ({
    id: el.getAttribute('data-book-id'),
    format: el.getAttribute('data-format'),
    title: el.querySelector('[data-testid="book-title"]')?.textContent?.trim() ?? '',
    author: el.querySelector('[data-testid="book-author"]')?.textContent?.trim() ?? '',
    badge: el.querySelector('[data-testid="book-format-badge"]')?.textContent?.trim() ?? '',
    missing: el.getAttribute('data-missing') === 'true',
  }));
`;

function readDb() {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const one = (sql, ...params) => db.prepare(sql).get(...params);
    const all = (sql, ...params) => db.prepare(sql).all(...params);
    return {
      userVersion: one('PRAGMA user_version').user_version,
      books: all('SELECT id, title, author, file_path, format, cover_path, added_at, last_opened_at FROM books ORDER BY added_at'),
      progress: all('SELECT book_id, cfi, anchor, offset, quote, scroll_percent, updated_at FROM reading_progress'),
      preferences: Object.fromEntries(all('SELECT key, value FROM preferences').map((row) => [row.key, row.value])),
    };
  } finally {
    db.close();
  }
}

async function firstRun() {
  // Simulate a Stage 2 install: seed localStorage values in the WebView2
  // profile, then start the new app version with a fresh (empty) database.
  const seedSession = await launch();
  try {
    await evaluate(
      seedSession.cdp,
      `(() => {
        const values = { theme: 'dark', fontFamily: 'sans', fontSize: 24, lineHeight: 2, maxWidth: 560, readingMode: 'paginated' };
        for (const [key, value] of Object.entries(values)) localStorage.setItem('lume.preferences.' + key, JSON.stringify(value));
        localStorage.setItem('lume.unrelated', 'keep');
        return Object.keys(localStorage).filter((k) => k.startsWith('lume.preferences.')).length;
      })()`,
    );
    await sleep(500);
  } finally {
    await stop(seedSession);
  }
  rmSync(dataDir, { recursive: true, force: true });

  const session = await launch();
  try {
    await waitForValue(
      session.cdp,
      'migration completed on first launch with empty database',
      `(async () => {
        if (!window.__TAURI_INTERNALS__) return null;
        const raw = await window.__TAURI_INTERNALS__.invoke('get_preference', { key: 'theme' });
        const store = raw == null ? null : JSON.parse(raw);
        return {
          hydrated: document.querySelector('main')?.dataset.preferencesHydrated === 'true',
          storedTheme: store ?? null,
          localStorageKeys: Object.keys(localStorage).filter((k) => k.startsWith('lume.preferences.')),
          unrelated: localStorage.getItem('lume.unrelated'),
        };
      })()`,
      (value) => value && value.hydrated && value.storedTheme === 'dark' && value.localStorageKeys.length === 0,
      20000,
    );
    await evaluate(session.cdp, EXPORT_HELPERS);
    const prefSnapshot = await evaluate(
      session.cdp,
      `(async () => {
        const keys = ['theme', 'fontFamily', 'fontSize', 'lineHeight', 'maxWidth', 'migration.localStorage.done'];
        const out = {};
        for (const key of keys) out[key] = await window.__lumeStored(key);
        out.remainingLocalStorage = Object.keys(localStorage).filter((k) => k.startsWith('lume.preferences.'));
        out.unrelated = localStorage.getItem('lume.unrelated');
        return out;
      })()`,
      { awaitPromise: true },
    );
    assert(prefSnapshot.theme === 'dark', 'theme not migrated');
    assert(prefSnapshot.fontFamily === 'sans', 'fontFamily not migrated');
    assert(prefSnapshot.fontSize === 24, 'fontSize not migrated');
    assert(prefSnapshot.lineHeight === 2, 'lineHeight not migrated');
    assert(prefSnapshot.maxWidth === 560, 'maxWidth not migrated');
    assert(prefSnapshot['migration.localStorage.done'] === true, 'migration marker missing');
    assert(prefSnapshot.remainingLocalStorage.length === 0, 'localStorage preference keys not cleared');
    assert(prefSnapshot.unrelated === 'keep', 'unrelated localStorage key was touched');
    console.log('PASS stage4-migration: Stage 2 localStorage preferences moved to SQLite and cleared from localStorage');

    // Import both fixtures through the normal open flow.
    for (const [file, expectedText, readyExpr] of [
      [epubFixture, 'LUME_CH1_MARKER', true],
      [mdFixture, 'Lume Technical Sample', false],
    ]) {
      const openResult = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(file)})`, {
        awaitPromise: true,
      });
      assert(openResult === 'ok', `openFileByPath failed: ${openResult}`);
      if (readyExpr) {
        await waitForValue(
          session.cdp,
          `chapter text for ${path.basename(file)}`,
          `(() => {
            const view = document.querySelector('foliate-view');
            const doc = view?.renderer?.getContents?.()[0]?.doc;
            return !document.querySelector('[data-testid="loading-indicator"]') && !!doc?.body?.innerText.includes(${JSON.stringify(expectedText)});
          })()`,
          (value) => value === true,
          30000,
        );
      } else {
        await waitForValue(
          session.cdp,
          `markdown text for ${path.basename(file)}`,
          `(() => {
            const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
            const article = root?.querySelector('[data-testid="markdown-content"]');
            return !document.querySelector('[data-testid="loading-indicator"]') && !!article?.innerText.includes(${JSON.stringify(expectedText)});
          })()`,
          (value) => value === true,
          30000,
        );
      }
      await evaluate(session.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
      await waitForValue(
        session.cdp,
        'library view after import',
        `!!document.querySelector('[data-testid="library-view"]')`,
        (value) => value === true,
      );
    }

    const cards = await waitForValue(
      session.cdp,
      'two library cards',
      'window.__lumeCards()',
      (value) => Array.isArray(value) && value.length === 2,
      15000,
    );
    const epubCard = cards.find((card) => card.format === 'epub');
    const mdCard = cards.find((card) => card.format === 'md');
    assert(epubCard && epubCard.title === 'Sample Code' && epubCard.author === 'Lume Fixtures' && epubCard.badge === 'EPUB', `EPUB card wrong: ${JSON.stringify(epubCard)}`);
    assert(mdCard && mdCard.title === 'Lume Technical Sample' && mdCard.badge === 'MD', `MD card wrong: ${JSON.stringify(mdCard)}`);
    await sleep(300);
    console.log('PASS stage4-import-run1: both fixtures appear in the library with correct titles, authors and badges');
  } finally {
    await stop(session);
  }
}

function inspectAfterFirstRun() {
  const db = readDb();
  assert(db.userVersion === 2, `user_version should be 2 after Migration 2, got ${db.userVersion}`);
  assert(db.books.length === 2, `expected 2 books, got ${db.books.length}`);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  for (const book of db.books) {
    assert(uuid.test(book.id), `book id is not UUID v4: ${book.id}`);
    assert(path.isAbsolute(book.file_path), `file_path is not absolute: ${book.file_path}`);
    assert(book.last_opened_at, 'last_opened_at not set on open');
    assert(book.cover_path === null, 'fixtures have no cover');
  }
  const epub = db.books.find((book) => book.format === 'epub');
  const md = db.books.find((book) => book.format === 'md');
  assert(epub.title === 'Sample Code' && epub.author === 'Lume Fixtures', `EPUB row wrong: ${JSON.stringify(epub)}`);
  assert(md.title === 'Lume Technical Sample' && md.author === '', `MD row wrong: ${JSON.stringify(md)}`);
  assert(db.preferences.theme === '"dark"', `theme preference wrong: ${db.preferences.theme}`);
  assert(db.preferences.fontFamily === '"sans"', 'fontFamily preference wrong');
  assert(db.preferences.fontSize === '24', 'fontSize preference wrong');
  assert(db.preferences.lineHeight === '2', 'lineHeight preference wrong');
  assert(db.preferences.maxWidth === '560', 'maxWidth preference wrong');
  assert(db.preferences['migration.localStorage.done'] === 'true', 'migration marker missing in DB');
  console.log('PASS stage4-db-inspection: SQLite file has user_version=2, 2 books with UUID v4 ids, and migrated preferences');
  return { epubId: epub.id, mdId: md.id };
}

async function secondRun() {
  const session = await launch();
  try {
    await evaluate(session.cdp, EXPORT_HELPERS);
    const cards = await waitForValue(
      session.cdp,
      'library restored from SQLite by a new process',
      'window.__lumeCards()',
      (value) => Array.isArray(value) && value.length === 2,
      20000,
    );
    assert(
      cards.map((card) => card.title).sort().join('|') === 'Lume Technical Sample|Sample Code',
      `restored library titles wrong: ${JSON.stringify(cards)}`,
    );
    const theme = await waitForValue(
      session.cdp,
      'migrated preferences restored in UI',
      `document.querySelector('main')?.dataset.theme`,
      (value) => value === 'dark',
      15000,
    );
    assert(theme === 'dark', 'migrated theme not applied after restart');
    console.log('PASS stage4-run2: new process restored the library and migrated preferences from SQLite');

    // Give the Markdown book progress, then delete it and check the cascade.
    const mdCard = cards.find((card) => card.format === 'md');
    await evaluate(
      session.cdp,
      `window.__TAURI_INTERNALS__.invoke('save_progress', { progress: {
        bookId: ${JSON.stringify(mdCard.id)},
        cfi: null,
        anchor: 'rust-example',
        offset: 0,
        quote: null,
        scrollPercent: 0.4,
        updatedAt: new Date().toISOString(),
      } })`,
      { awaitPromise: true },
    );
    await evaluate(
      session.cdp,
      `document.querySelector('[data-testid="library-book"][data-book-id="${mdCard.id}"] [data-testid="book-delete-button"]').click()`,
    );
    await waitForValue(
      session.cdp,
      'one card after delete',
      'window.__lumeCards()',
      (value) => Array.isArray(value) && value.length === 1,
      15000,
    );
    const progress = await evaluate(
      session.cdp,
      `window.__TAURI_INTERNALS__.invoke('get_progress', { bookId: ${JSON.stringify(mdCard.id)} })`,
      { awaitPromise: true },
    );
    assert(progress === null, `progress not removed with book: ${JSON.stringify(progress)}`);
    await sleep(300);
    console.log('PASS stage4-delete: deleting a book removes its card, row and reading_progress');
  } finally {
    await stop(session);
  }
}

function inspectAfterSecondRun(ids) {
  const db = readDb();
  assert(db.books.length === 1 && db.books[0].format === 'epub', `expected only EPUB book left: ${JSON.stringify(db.books)}`);
  // Opening the EPUB in run 2 saved its own progress row; the deleted
  // Markdown book's row must be gone (cascade).
  const stale = db.progress.filter((row) => row.book_id !== db.books[0].id);
  assert(stale.length === 0, `expected cascade to clear the Markdown reading_progress: ${JSON.stringify(db.progress)}`);
  assert(db.progress.every((row) => row.book_id === ids.epubId), 'progress rows belong to the remaining EPUB book');
  assert(db.preferences.theme === '"dark"', 'preferences changed unexpectedly');
  console.log('PASS stage4-db-after-delete: SQLite shows 1 book, Markdown progress removed by cascade, EPUB progress kept, preferences kept');
}

try {
  if (!existsSync(exePath)) {
    throw new Error(`Debug binary missing: ${exePath}. Run "pnpm tauri build --debug --no-bundle" first.`);
  }
  if (!existsSync(epubFixture) || !existsSync(mdFixture)) throw new Error('Fixtures missing');
  await firstRun();
  const ids = inspectAfterFirstRun();
  await secondRun();
  inspectAfterSecondRun(ids);
  console.log('Stage 4 verification PASS');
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
