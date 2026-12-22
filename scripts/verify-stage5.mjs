// Verifies Stage 5 highlight/note persistence across a real process restart:
//  - EPUB: create a highlight + note through the floating toolbar, quit, relaunch,
//    open -> DB row intact and overlay rendered at the saved CFI
//  - Markdown: create a highlight + note, quit, relaunch, open -> DB row intact,
//    Shadow DOM mark rendered, drawer shows the note
//  - SQLite annotations table has the exact schema and both rows
//
// Run with: node scripts/verify-stage5.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const epubFixture = path.join(root, 'fixtures', 'sample-code.epub');
const mdFixture = path.join(root, 'fixtures', 'sample-technical.md');
const mdNeedle = 'This fixture exercises the Markdown pipeline';
const port = 9554;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'lume-stage5-'));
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

const HELPERS = `
  window.__lumeOpenBook = (p) => window.__LUME_E2E__.openFileByPath(p).then(() => 'ok', (error) => 'error: ' + error);
  window.__lumeBookByFile = async (suffix) => {
    const books = await window.__TAURI_INTERNALS__.invoke('list_books', {});
    return books.find((book) => book.filePath.endsWith(suffix)) ?? null;
  };
  window.__lumeAnnotations = async (suffix) => {
    const book = await window.__lumeBookByFile(suffix);
    return book ? await window.__TAURI_INTERNALS__.invoke('list_annotations', { bookId: book.id }) : null;
  };
  window.__lumeSetInput = (selector, value) => {
    const input = document.querySelector(selector);
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  window.__lumeSelectEpub = (text) => {
    const view = document.querySelector('foliate-view');
    const doc = view?.renderer?.getContents?.()?.[0]?.doc;
    if (!doc) return 'no document';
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
        return 'ok';
      }
      node = walker.nextNode();
    }
    return 'text not found';
  };
  window.__lumeSelectMarkdown = (text) => {
    const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
    const article = root?.querySelector('[data-testid="markdown-content"]');
    if (!root || !article) return 'no markdown root';
    const walker = article.ownerDocument.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue ?? '';
      const index = value.indexOf(text);
      if (index >= 0) {
        const range = article.ownerDocument.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + text.length);
        const selection = root.getSelection?.() ?? window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
        return 'ok';
      }
      node = walker.nextNode();
    }
    return 'text not found';
  };
  window.__lumeEpubHighlight = () => {
    const view = document.querySelector('foliate-view');
    const content = view?.renderer?.getContents?.()?.[0];
    const groups = content?.overlayer?.element
      ? Array.from(content.overlayer.element.querySelectorAll('g'))
      : [];
    return {
      index: content?.index ?? null,
      text: content?.doc?.body?.innerText ?? '',
      fills: groups.map((group) => group.getAttribute('fill')),
      rects: groups.map((group) => group.querySelectorAll('rect').length),
    };
  };
  window.__lumeMarkdownHighlight = () => {
    const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
    const article = root?.querySelector('[data-testid="markdown-content"]');
    const marks = article ? Array.from(article.querySelectorAll('mark.lume-annotation-mark')) : [];
    return {
      marks: marks.map((mark) => ({
        id: mark.getAttribute('data-annotation-id'),
        color: mark.getAttribute('data-annotation-color'),
        text: mark.textContent ?? '',
      })),
      drawerOpen: !!document.querySelector('[data-testid="annotations-drawer"]'),
      noteValue: document.querySelector('[data-testid="annotation-note-input"]')?.value ?? null,
      unavailable: !!document.querySelector('[data-testid="annotation-unavailable"]'),
      toast: !!document.querySelector('[data-testid="error-toast"]'),
    };
  };
`;

function readAnnotations() {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const columns = db.prepare('PRAGMA table_info(annotations)').all().map((row) => row.name);
    const rows = db
      .prepare('SELECT id, book_id, anchor, selected_text, note, color, created_at FROM annotations ORDER BY created_at ASC')
      .all();
    const books = db.prepare('SELECT id, format FROM books').all();
    const fk = db.prepare('PRAGMA foreign_key_list(annotations)').all();
    return { version, columns, rows, books, fk };
  } finally {
    db.close();
  }
}

async function openFromLibrary(session, format) {
  await evaluate(
    session.cdp,
    `(() => {
      const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find((el) => el.getAttribute('data-format') === '${format}');
      if (!card) throw new Error('missing card ${format}');
      card.click();
      return true;
    })()`,
  );
}

try {
  if (!existsSync(exePath)) {
    throw new Error(`Debug binary missing: ${exePath}. Run "pnpm tauri build --debug --no-bundle" first.`);
  }

  // Run 1: create an EPUB highlight and a Markdown highlight with notes through the UI.
  const first = await launch();
  try {
    await evaluate(first.cdp, HELPERS);
    const opened = await evaluate(first.cdp, `window.__lumeOpenBook(${JSON.stringify(epubFixture)})`, {
      awaitPromise: true,
    });
    assert(opened === 'ok', `open EPUB failed: ${opened}`);
    await waitForValue(
      first.cdp,
      'EPUB ready',
      `(() => {
        const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
        return !!doc?.body?.innerText.includes('LUME_CH1_MARKER') && !document.querySelector('[data-testid="loading-indicator"]');
      })()`,
      (value) => value === true,
      30000,
    );
    const selectedEpub = await evaluate(first.cdp, `window.__lumeSelectEpub('LUME_CH1_MARKER')`);
    assert(selectedEpub === 'ok', `EPUB selection failed: ${selectedEpub}`);
    await waitForValue(
      first.cdp,
      'EPUB toolbar',
      `!!document.querySelector('[data-testid="highlight-toolbar"]')`,
      (value) => value === true,
      8000,
    );
    assert(
      await evaluate(first.cdp, `window.__lumeSetInput('[data-testid="highlight-note-input"]', 'EPUB restart note')`),
      'EPUB note input missing',
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="highlight-color-green"]').click()`);
    await waitForValue(
      first.cdp,
      'EPUB annotation persisted',
      `window.__lumeAnnotations('sample-code.epub')`,
      (rows) => Array.isArray(rows) && rows.length === 1 && rows[0].note === 'EPUB restart note' && rows[0].color === 'green',
      10000,
    );

    const openedMd = await evaluate(first.cdp, `window.__lumeOpenBook(${JSON.stringify(mdFixture)})`, {
      awaitPromise: true,
    });
    assert(openedMd === 'ok', `open Markdown failed: ${openedMd}`);
    await waitForValue(
      first.cdp,
      'Markdown ready',
      `(() => {
        const article = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot?.querySelector('[data-testid="markdown-content"]');
        return !!article?.innerText.includes('Lume Technical Sample') && !document.querySelector('[data-testid="loading-indicator"]');
      })()`,
      (value) => value === true,
      30000,
    );
    const selectedMd = await evaluate(first.cdp, `window.__lumeSelectMarkdown(${JSON.stringify(mdNeedle)})`);
    assert(selectedMd === 'ok', `Markdown selection failed: ${selectedMd}`);
    await waitForValue(
      first.cdp,
      'Markdown toolbar',
      `!!document.querySelector('[data-testid="highlight-toolbar"]')`,
      (value) => value === true,
      8000,
    );
    assert(
      await evaluate(first.cdp, `window.__lumeSetInput('[data-testid="highlight-note-input"]', 'Markdown restart note')`),
      'Markdown note input missing',
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="highlight-color-blue"]').click()`);
    await waitForValue(
      first.cdp,
      'Markdown annotation persisted',
      `window.__lumeAnnotations('sample-technical.md')`,
      (rows) => Array.isArray(rows) && rows.length === 1 && rows[0].note === 'Markdown restart note' && rows[0].color === 'blue',
      10000,
    );
    await sleep(300);
  } finally {
    await stop(first);
  }

  // Inspect the SQLite annotations table directly.
  const stored = readAnnotations();
  assert(stored.version === 3, `user_version should be 3 after Migration 3, got ${stored.version}`);
  assert(
    JSON.stringify(stored.columns) ===
      JSON.stringify(['id', 'book_id', 'anchor', 'selected_text', 'note', 'color', 'created_at']),
    `annotations columns wrong: ${JSON.stringify(stored.columns)}`,
  );
  assert(stored.fk.some((row) => row.table === 'books' && String(row.on_delete).toUpperCase() === 'CASCADE'), 'annotations FK cascade missing');
  assert(stored.rows.length === 2, `expected 2 annotation rows, got ${stored.rows.length}`);
  const epubRow = stored.rows.find((row) => row.selected_text === 'LUME_CH1_MARKER');
  const mdRow = stored.rows.find((row) => row.selected_text === mdNeedle);
  assert(epubRow && epubRow.anchor.startsWith('epubcfi(') && /^epubcfi\(/.test(epubRow.anchor), `EPUB anchor is not a CFI: ${epubRow?.anchor}`);
  assert(epubRow.note === 'EPUB restart note' && epubRow.color === 'green', 'EPUB row content wrong');
  const mdAnchor = JSON.parse(mdRow.anchor);
  assert(mdAnchor.exact === mdNeedle && typeof mdAnchor.prefix === 'string' && typeof mdAnchor.suffix === 'string', 'Markdown anchor is not a text quote');
  assert(mdRow.note === 'Markdown restart note' && mdRow.color === 'blue', 'Markdown row content wrong');
  console.log('PASS stage5-db: annotations table holds EPUB CFI + Markdown text-quote rows after quit (user_version=3)');

  // Run 2: a brand-new process restores highlights, notes and rendering.
  const second = await launch();
  try {
    await evaluate(second.cdp, HELPERS);
    await openFromLibrary(second, 'epub');
    await waitForValue(
      second.cdp,
      'EPUB highlight restored',
      `window.__lumeEpubHighlight()`,
      (value) =>
        !!value &&
        value.text.includes('LUME_CH1_MARKER') &&
        value.fills.includes('#4ade80') &&
        value.rects.some((count) => count > 0),
      30000,
    );
    await waitForValue(
      second.cdp,
      'EPUB annotations button enabled',
      `!!document.querySelector('[data-testid="annotations-toggle-button"]') && !document.querySelector('[data-testid="annotations-toggle-button"]').disabled`,
      (value) => value === true,
      8000,
    );
    await evaluate(second.cdp, `document.querySelector('[data-testid="annotations-toggle-button"]').click()`);
    await waitForValue(
      second.cdp,
      'EPUB drawer note',
      `window.__lumeMarkdownHighlight()`,
      (value) => value.drawerOpen && value.noteValue === 'EPUB restart note',
      8000,
    );
    console.log('PASS stage5-epub: new process restored the EPUB highlight at the saved CFI with its note');

    await evaluate(second.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
    await waitForValue(
      second.cdp,
      'library view in run 2',
      `!!document.querySelector('[data-testid="library-view"]')`,
      (value) => value === true,
      10000,
    );
    await openFromLibrary(second, 'md');
    await waitForValue(
      second.cdp,
      'Markdown highlight restored',
      `window.__lumeMarkdownHighlight()`,
      (value) =>
        !!value &&
        value.marks.length === 1 &&
        value.marks[0].color === 'blue' &&
        value.marks[0].text === mdNeedle,
      30000,
    );
    await evaluate(second.cdp, `document.querySelector('[data-testid="annotations-toggle-button"]').click()`);
    await waitForValue(
      second.cdp,
      'Markdown drawer note',
      `window.__lumeMarkdownHighlight()`,
      (value) => value.drawerOpen && value.noteValue === 'Markdown restart note' && !value.toast,
      8000,
    );
    console.log('PASS stage5-markdown: new process restored the Shadow DOM mark and the drawer note');
  } finally {
    await stop(second);
  }
  console.log('Stage 5 highlight persistence verification PASS');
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
