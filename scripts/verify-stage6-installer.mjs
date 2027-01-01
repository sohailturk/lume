// Verifies the Stage 6 Windows installer on a clean app-data profile:
//  - silently installs the NSIS installer produced by `pnpm tauri build`
//  - launches the installed release exe (no debug E2E bridge) with isolated data
//  - imports both fixtures (the picker cannot be automated, so the same
//    import_book command is seeded and each card is opened through the UI,
//    which runs the real parse/metadata/open pipeline)
//  - creates EPUB/Markdown highlights and reading positions through the UI
//  - quits, relaunches a brand-new installed process, and verifies the library,
//    progress and annotations are restored
//  - uninstalls silently when done
//
// Run with: pnpm tauri build && node scripts/verify-stage6-installer.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const epubFixture = path.join(root, 'fixtures', 'sample-code.epub');
const mdFixture = path.join(root, 'fixtures', 'sample-technical.md');
const mdNeedle = 'This fixture exercises the Markdown pipeline';
const port = 9571;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'lume-stage6-installer-'));
const dataDir = path.join(tempRoot, 'data');
const profileDir = path.join(tempRoot, 'profile');
const dbPath = path.join(dataDir, 'lume.db');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killLumeProcesses() {
  try {
    execFileSync('taskkill', ['/im', 'Lume.exe', '/t', '/f'], { stdio: 'ignore' });
  } catch {
    // none running
  }
  try {
    execFileSync('taskkill', ['/im', 'lume.exe', '/t', '/f'], { stdio: 'ignore' });
  } catch {
    // none running
  }
}

function createOutputCapture(stream) {
  const lines = [];
  let partial = '';
  const maxLines = 200;
  stream?.setEncoding('utf8');
  stream?.on('data', (chunk) => {
    const parts = `${partial}${chunk}`.split(/\r?\n/);
    partial = parts.pop() ?? '';
    for (const line of parts) {
      lines.push(line);
      if (lines.length > maxLines) lines.shift();
    }
    if (partial.length > 8192) {
      lines.push(partial);
      if (lines.length > maxLines) lines.shift();
      partial = '';
    }
  });
  return {
    tail(count = 30) {
      const all = partial ? [...lines, partial] : lines;
      return all.slice(-count).join('\n') || '(no output)';
    },
  };
}

function formatProcessDiagnostics({ child, stdout, stderr, getSpawnError, exePath }) {
  const spawnError = getSpawnError?.();
  const exitCode = child?.exitCode;
  const signal = child?.signalCode;
  const exitDescription =
    exitCode !== null && exitCode !== undefined
      ? String(exitCode)
      : signal
        ? `terminated by ${signal}`
        : 'still running';
  return [
    `exe: ${exePath ?? '(unknown)'}`,
    `exit code: ${exitDescription}`,
    spawnError ? `spawn error: ${spawnError}` : null,
    `stdout (last 30 lines):\n${stdout ? stdout.tail(30) : '(not captured)'}`,
    `stderr (last 30 lines):\n${stderr ? stderr.tail(30) : '(not captured)'}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function describeError(error) {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  const code =
    cause && typeof cause === 'object' && 'code' in cause && cause.code
      ? ` (${cause.code})`
      : '';
  return `${error.name}: ${error.message}${code}`;
}

function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let timer;
    const finish = (exited) => {
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    child.once('exit', onExit);
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

async function killProcessTree(child) {
  if (!child?.pid) return;
  if (child.exitCode === null && child.signalCode === null) {
    if (process.platform === 'win32') {
      try {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // already exited
      }
    } else {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }
  }
  const exited = await waitForChildExit(child, 5000);
  if (!exited) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await waitForChildExit(child, 2000);
  }
}

function findInstaller() {
  const nsisDir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  assert(existsSync(nsisDir), `NSIS output directory missing: ${nsisDir}. Run "pnpm tauri build" first.`);
  const installers = readdirSync(nsisDir)
    .filter((name) => name.endsWith('-setup.exe'))
    .map((name) => path.join(nsisDir, name));
  assert(installers.length > 0, `No NSIS installer found in ${nsisDir}`);
  const installer = installers.sort().at(-1);
  const size = statSync(installer).size;
  assert(size > 1024 * 1024, `Installer looks too small (${size} bytes): ${installer}`);
  return { installer, size };
}

function findInstalledExe() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA ?? '', 'Lume', 'Lume.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Lume', 'Lume.exe'),
    path.join(process.env.ProgramFiles ?? '', 'Lume', 'Lume.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Lume', 'Lume.exe'),
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  assert(found, `Installed Lume.exe not found in: ${candidates.join(', ')}`);
  return found;
}

async function waitForPage(timeoutMs, processState) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'not started';
  while (Date.now() < deadline) {
    const spawnError = processState.getSpawnError();
    if (spawnError) {
      throw new Error(
        `Failed to start ${processState.exePath} (${spawnError})\n${formatProcessDiagnostics(processState)}`,
      );
    }
    if (processState.child.exitCode !== null || processState.child.signalCode !== null) {
      throw new Error(
        `Process exited before CDP came up\n${formatProcessDiagnostics(processState)}`,
      );
    }
    try {
      const versionResponse = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!versionResponse.ok) {
        throw new Error(`/json/version returned HTTP ${versionResponse.status}`);
      }
      await versionResponse.text();
      const listResponse = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!listResponse.ok) {
        throw new Error(`/json/list returned HTTP ${listResponse.status}`);
      }
      const targets = await listResponse.json();
      const page = Array.isArray(targets)
        ? targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)
        : null;
      if (page) return page;
      lastError = `no page target yet (${Array.isArray(targets) ? targets.length : 0} targets)`;
    } catch (error) {
      lastError = describeError(error);
    }
    await sleep(250);
  }
  throw new Error(
    `No CDP page target on 127.0.0.1:${port} within ${timeoutMs} ms (${lastError})\n${formatProcessDiagnostics(processState)}`,
  );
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

async function evaluate(cdp, expression, { awaitPromise = true } = {}) {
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

async function waitForValue(cdp, label, expression, predicate, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evaluate(cdp, expression, { awaitPromise: true });
      if (predicate(last)) return last;
    } catch (error) {
      last = `error: ${error}`;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label}; last value: ${JSON.stringify(last)}`);
}

const HELPERS = `
  window.__lumeBookByFile = async (suffix) => {
    const books = await window.__TAURI_INTERNALS__.invoke('list_books', {});
    return books.find((book) => book.filePath.endsWith(suffix)) ?? null;
  };
  window.__lumeAnnotations = async (suffix) => {
    const book = await window.__lumeBookByFile(suffix);
    return book ? await window.__TAURI_INTERNALS__.invoke('list_annotations', { bookId: book.id }) : null;
  };
  window.__lumeProgress = async (suffix) => {
    const book = await window.__lumeBookByFile(suffix);
    return book ? await window.__TAURI_INTERNALS__.invoke('get_progress', { bookId: book.id }) : null;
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
    const scroller = root?.querySelector('[data-testid="markdown-scroller"]');
    const marks = article ? Array.from(article.querySelectorAll('mark.lume-annotation-mark')) : [];
    return {
      marks: marks.map((mark) => ({
        id: mark.getAttribute('data-annotation-id'),
        color: mark.getAttribute('data-annotation-color'),
        text: mark.textContent ?? '',
      })),
      scrollLeft: scroller?.scrollLeft ?? null,
      scrollTop: scroller?.scrollTop ?? null,
      mode: scroller?.dataset.mode ?? null,
      drawerOpen: !!document.querySelector('[data-testid="annotations-drawer"]'),
      noteValue: document.querySelector('[data-testid="annotation-note-input"]')?.value ?? null,
      toast: !!document.querySelector('[data-testid="error-toast"]'),
    };
  };
`;

async function launch(exePath) {
  killLumeProcesses();
  await sleep(400);
  const child = spawn(exePath, [], {
    cwd: root,
    env: {
      ...process.env,
      LUME_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: profileDir,
      LUME_CDP_PORT: String(port),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  const stdout = createOutputCapture(child.stdout);
  const stderr = createOutputCapture(child.stderr);
  let spawnError = null;
  child.on('error', (error) => {
    spawnError = error;
  });
  const processState = {
    child,
    stdout,
    stderr,
    exePath,
    getSpawnError: () => spawnError,
  };
  let cdp;
  try {
    const target = await waitForPage(60000, processState);
    cdp = await connectCdp(target.webSocketDebuggerUrl);
    await waitForValue(
      cdp,
      'installed library shell',
      `document.readyState === 'complete' && !!window.__TAURI_INTERNALS__ && !!document.querySelector('[data-testid="library-view"]') && document.querySelector('main')?.dataset.preferencesHydrated === 'true'`,
      (value) => value === true,
      30000,
    );
    const releaseBridge = await evaluate(cdp, `typeof window.__LUME_E2E__`);
    assert(releaseBridge === 'undefined', `Release build unexpectedly exposes __LUME_E2E__ (${releaseBridge})`);
    await evaluate(cdp, HELPERS);
    return { child, cdp };
  } catch (error) {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    await killProcessTree(child);
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('stdout (last 30 lines):')) throw error;
    const wrapped = new Error(
      `${message}\n${formatProcessDiagnostics(processState)}`,
      error instanceof Error ? { cause: error } : undefined,
    );
    throw wrapped;
  }
}

async function stop({ child, cdp }) {
  try {
    cdp?.close();
  } catch {
    // ignore
  }
  await killProcessTree(child);
  await sleep(400);
}

async function openCard(cdp, format) {
  await evaluate(
    cdp,
    `(() => {
      const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find((el) => el.getAttribute('data-format') === '${format}');
      if (!card) throw new Error('missing card ${format}');
      card.click();
      return true;
    })()`,
  );
}

function readDb() {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      userVersion: db.prepare('PRAGMA user_version').get().user_version,
      books: db.prepare('SELECT id, title, author, file_path, format, cover_path, last_opened_at FROM books ORDER BY added_at').all(),
      progress: db.prepare('SELECT book_id, cfi, anchor, offset, quote, scroll_percent FROM reading_progress').all(),
      annotations: db.prepare('SELECT id, book_id, anchor, selected_text, note, color FROM annotations ORDER BY created_at').all(),
    };
  } finally {
    db.close();
  }
}

let installedExe = null;
try {
  if (!existsSync(epubFixture) || !existsSync(mdFixture)) throw new Error('Fixtures missing');
  const { installer, size } = findInstaller();
  console.log(`PASS installer-artifact: ${installer} (${size} bytes)`);

  killLumeProcesses();
  const install = spawnSync(installer, ['/S'], { stdio: 'inherit' });
  assert(install.status === 0, `Silent install failed (exit ${install.status})`);
  const findDeadline = Date.now() + 30000;
  while (Date.now() < findDeadline) {
    try {
      installedExe = findInstalledExe();
      break;
    } catch {
      await sleep(500);
    }
  }
  assert(installedExe, 'Installed Lume.exe did not appear after silent install');
  console.log(`PASS installed-exe: ${installedExe}`);

  // Run 1: fresh app data, seed both fixtures, open through cards, save
  // position and create annotations through the UI.
  const first = await launch(installedExe);
  try {
    const seeded = await evaluate(
      first.cdp,
      `(async () => {
        const now = new Date().toISOString();
        const books = [
          { id: crypto.randomUUID(), title: 'sample-code.epub', author: '', filePath: ${JSON.stringify(epubFixture)}, format: 'epub', coverPath: null, addedAt: now, lastOpenedAt: now },
          { id: crypto.randomUUID(), title: 'sample-technical.md', author: '', filePath: ${JSON.stringify(mdFixture)}, format: 'md', coverPath: null, addedAt: now, lastOpenedAt: now },
        ];
        for (const book of books) {
          await window.__TAURI_INTERNALS__.invoke('import_book', { book });
        }
        return books.length;
      })()`,
    );
    assert(seeded === 2, `seeding fixtures failed: ${seeded}`);
    await evaluate(first.cdp, `location.reload(); true`);
    const cards = await waitForValue(
      first.cdp,
      'seeded library cards after reload',
      `Array.from(document.querySelectorAll('[data-testid="library-book"]')).map((el) => ({ format: el.getAttribute('data-format'), title: el.querySelector('[data-testid="book-title"]')?.textContent ?? '' }))`,
      (value) => Array.isArray(value) && value.length === 2,
      20000,
    );
    assert(cards.some((card) => card.format === 'epub') && cards.some((card) => card.format === 'md'), `missing seeded cards: ${JSON.stringify(cards)}`);
    await evaluate(first.cdp, HELPERS);

    await openCard(first.cdp, 'epub');
    await waitForValue(
      first.cdp,
      'installed EPUB open',
      `(() => {
        const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
        return !!doc?.body?.innerText.includes('LUME_CH1_MARKER') && !document.querySelector('[data-testid="loading-indicator"]') && document.querySelector('[data-testid="book-name"]')?.textContent === 'sample-code.epub';
      })()`,
      (value) => value === true,
      30000,
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="toc-toggle-button"]').click()`);
    await waitForValue(first.cdp, 'EPUB TOC open', `!!document.querySelector('[data-testid="toc-drawer"]')`, (value) => value === true, 8000);
    await evaluate(first.cdp, `document.querySelector('[data-toc-href$="/ch2.xhtml"]').click()`);
    await waitForValue(
      first.cdp,
      'EPUB chapter 2',
      `(() => {
        const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
        return !!doc?.body?.innerText.includes('LUME_CH2_MARKER');
      })()`,
      (value) => value === true,
      15000,
    );
    const selectedEpub = await evaluate(first.cdp, `window.__lumeSelectEpub('LUME_CH2_MARKER')`);
    assert(selectedEpub === 'ok', `EPUB selection failed: ${selectedEpub}`);
    await waitForValue(first.cdp, 'EPUB highlight toolbar', `!!document.querySelector('[data-testid="highlight-toolbar"]')`, (value) => value === true, 8000);
    assert(
      await evaluate(first.cdp, `window.__lumeSetInput('[data-testid="highlight-note-input"]', 'Installed EPUB note')`),
      'EPUB note input missing',
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="highlight-color-green"]').click()`);
    await waitForValue(
      first.cdp,
      'EPUB annotation saved',
      `window.__lumeAnnotations('sample-code.epub')`,
      (rows) => Array.isArray(rows) && rows.length === 1 && rows[0].note === 'Installed EPUB note' && rows[0].color === 'green',
      10000,
    );
    await waitForValue(
      first.cdp,
      'EPUB progress saved',
      `window.__lumeProgress('sample-code.epub')`,
      (progress) => !!progress && typeof progress.cfi === 'string' && progress.cfi.startsWith('epubcfi('),
      10000,
    );

    await evaluate(first.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
    await waitForValue(first.cdp, 'library after EPUB', `!!document.querySelector('[data-testid="library-view"]')`, (value) => value === true, 10000);
    await openCard(first.cdp, 'md');
    await waitForValue(
      first.cdp,
      'installed Markdown open',
      `(() => {
        const article = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot?.querySelector('[data-testid="markdown-content"]');
        return !!article?.innerText.includes('Lume Technical Sample') && !document.querySelector('[data-testid="loading-indicator"]') && document.querySelector('[data-testid="book-name"]')?.textContent === 'sample-technical.md';
      })()`,
      (value) => value === true,
      30000,
    );
    const selectedMd = await evaluate(first.cdp, `window.__lumeSelectMarkdown(${JSON.stringify(mdNeedle)})`);
    assert(selectedMd === 'ok', `Markdown selection failed: ${selectedMd}`);
    await waitForValue(first.cdp, 'Markdown highlight toolbar', `!!document.querySelector('[data-testid="highlight-toolbar"]')`, (value) => value === true, 8000);
    assert(
      await evaluate(first.cdp, `window.__lumeSetInput('[data-testid="highlight-note-input"]', 'Installed Markdown note')`),
      'Markdown note input missing',
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="highlight-color-blue"]').click()`);
    await waitForValue(
      first.cdp,
      'Markdown annotation saved',
      `window.__lumeAnnotations('sample-technical.md')`,
      (rows) => Array.isArray(rows) && rows.length === 1 && rows[0].note === 'Installed Markdown note' && rows[0].color === 'blue',
      10000,
    );
    await evaluate(
      first.cdp,
      `(() => {
        const button = document.querySelector('[data-testid="mode-toggle-button"]');
        if (button && button.getAttribute('data-mode') !== 'scroll') button.click();
        return true;
      })()`,
    );
    await waitForValue(
      first.cdp,
      'Markdown scrolled mode',
      `document.querySelector('[data-testid="mode-toggle-button"]')?.getAttribute('data-mode')`,
      (value) => value === 'scroll',
      8000,
    );
    await evaluate(first.cdp, `document.querySelector('[data-testid="toc-toggle-button"]').click()`);
    await waitForValue(first.cdp, 'Markdown TOC open', `!!document.querySelector('[data-testid="toc-drawer"]')`, (value) => value === true, 8000);
    await evaluate(first.cdp, `document.querySelector('[data-toc-href="#local-image"]').click()`);
    await waitForValue(
      first.cdp,
      'Markdown scrolled to Local Image section',
      `window.__lumeMarkdownHighlight()`,
      (value) => value && (value.scrollTop ?? 0) > 0,
      10000,
    );
    const savedMdPosition = await waitForValue(
      first.cdp,
      'Markdown progress saved',
      `(async () => ({ progress: await window.__lumeProgress('sample-technical.md'), view: window.__lumeMarkdownHighlight() }))()`,
      (value) =>
        !!value?.progress &&
        typeof value.progress.anchor === 'string' &&
        value.progress.anchor.length > 0 &&
        value.progress.scrollPercent > 0,
      10000,
    );
    await sleep(700);
    console.log(`PASS installed-run1: both fixtures opened, highlights created, progress saved (${savedMdPosition.progress.anchor})`);
  } finally {
    await stop(first);
  }

  const db = readDb();
  assert(db.userVersion === 4, `user_version should be 4, got ${db.userVersion}`);
  assert(db.books.length === 2, `expected 2 books, got ${db.books.length}`);
  const epubBook = db.books.find((book) => book.format === 'epub');
  const mdBook = db.books.find((book) => book.format === 'md');
  assert(epubBook?.title === 'Sample Code' && epubBook.author === 'Lume Fixtures', `EPUB metadata wrong: ${JSON.stringify(epubBook)}`);
  assert(mdBook?.title === 'Lume Technical Sample', `Markdown metadata wrong: ${JSON.stringify(mdBook)}`);
  assert(db.progress.length === 2, `expected 2 progress rows, got ${db.progress.length}`);
  assert(db.annotations.length === 2, `expected 2 annotations, got ${db.annotations.length}`);
  assert(db.annotations.some((row) => row.note === 'Installed EPUB note' && row.anchor.startsWith('epubcfi(')), 'EPUB annotation row missing');
  assert(db.annotations.some((row) => row.note === 'Installed Markdown note' && row.anchor.includes(mdNeedle)), 'Markdown annotation row missing');
  console.log('PASS installed-db: SQLite has both books, progress rows and annotations after quit');

  // Run 2: brand-new installed process restores library, progress and annotations.
  const second = await launch(installedExe);
  try {
    const cards = await waitForValue(
      second.cdp,
      'library restored in installed app',
      `Array.from(document.querySelectorAll('[data-testid="library-book"]')).map((el) => ({ format: el.getAttribute('data-format'), title: el.querySelector('[data-testid="book-title"]')?.textContent ?? '' }))`,
      (value) => Array.isArray(value) && value.length === 2 && value.some((card) => card.title === 'Sample Code') && value.some((card) => card.title === 'Lume Technical Sample'),
      20000,
    );
    assert(cards.length === 2, `restored cards wrong: ${JSON.stringify(cards)}`);

    await openCard(second.cdp, 'epub');
    await waitForValue(
      second.cdp,
      'EPUB progress and highlight restored',
      `window.__lumeEpubHighlight()`,
      (value) =>
        !!value &&
        value.text.includes('LUME_CH2_MARKER') &&
        !value.text.includes('LUME_CH1_MARKER') &&
        value.fills.includes('#4ade80') &&
        value.rects.some((count) => count > 0),
      30000,
    );
    await waitForValue(
      second.cdp,
      'EPUB annotations drawer enabled',
      `!!document.querySelector('[data-testid="annotations-toggle-button"]') && !document.querySelector('[data-testid="annotations-toggle-button"]').disabled`,
      (value) => value === true,
      8000,
    );
    await evaluate(second.cdp, `document.querySelector('[data-testid="annotations-toggle-button"]').click()`);
    await waitForValue(
      second.cdp,
      'EPUB annotation note restored',
      `window.__lumeMarkdownHighlight()`,
      (value) => !!value && value.drawerOpen && value.noteValue === 'Installed EPUB note' && !value.toast,
      8000,
    );
    console.log('PASS installed-epub-restore: new installed process restored EPUB progress, highlight and note');

    await evaluate(second.cdp, `document.querySelector('[data-testid="library-button"]').click()`);
    await waitForValue(second.cdp, 'library view in run 2', `!!document.querySelector('[data-testid="library-view"]')`, (value) => value === true, 10000);
    await openCard(second.cdp, 'md');
    await waitForValue(
      second.cdp,
      'Markdown progress and highlight restored',
      `window.__lumeMarkdownHighlight()`,
      (value) =>
        !!value &&
        value.mode === 'scroll' &&
        value.marks.length === 1 &&
        value.marks[0].color === 'blue' &&
        value.marks[0].text === mdNeedle &&
        (value.scrollTop ?? 0) > 0,
      30000,
    );
    await evaluate(second.cdp, `document.querySelector('[data-testid="annotations-toggle-button"]').click()`);
    await waitForValue(
      second.cdp,
      'Markdown annotation note restored',
      `window.__lumeMarkdownHighlight()`,
      (value) => !!value && value.drawerOpen && value.noteValue === 'Installed Markdown note' && !value.toast,
      8000,
    );
    console.log('PASS installed-markdown-restore: new installed process restored Markdown progress, highlight and note');
  } finally {
    await stop(second);
  }
  console.log('Stage 6 installer verification PASS');
} catch (error) {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  killLumeProcesses();
  try {
    if (installedExe && existsSync(installedExe)) {
      const uninstaller = path.join(path.dirname(installedExe), 'uninstall.exe');
      if (existsSync(uninstaller)) {
        spawnSync(uninstaller, ['/S'], { stdio: 'ignore' });
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline && existsSync(installedExe)) await sleep(500);
      }
    }
  } catch {
    // ignore uninstall cleanup errors
  }
  try {
    rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}
