// Verifies that the paginated <-> scrolled reading mode persists across a
// real app restart (two separate lume.exe processes) using the debug binary
// and its normal WebView2 user-data folder.
//
// msedgedriver (used by `pnpm test:e2e`) launches the app with a temporary
// WebView2 profile, so the WebdriverIO spec simulates the restart with a page
// refresh; this script covers the true process restart through CDP.
//
// Run with: node scripts/verify-stage1-persistence.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const fixture = path.join(root, 'fixtures', 'sample-code.epub');
const port = 9451;
const STORAGE_KEY = 'lume.preferences.readingMode';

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
    await sleep(150);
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
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: 'ignore',
    windowsHide: false,
  });
  const target = await waitForPage(60000);
  const cdp = await connectCdp(target.webSocketDebuggerUrl);
  await waitForValue(
    cdp,
    'app shell',
    `document.readyState === 'complete' && !!window.__LUME_E2E__ && !!document.querySelector('[data-testid="mode-toggle-button"], [data-testid="library-view"]')`,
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
  // Ask the window to close first so WebView2 can flush its profile.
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

const modeButtonExpr = `document.querySelector('[data-testid="mode-toggle-button"]')?.getAttribute('data-mode')`;
const storedModeExpr = `(() => window.__TAURI_INTERNALS__.invoke('get_preference', { key: 'readingMode' }).then((raw) => (raw == null ? null : JSON.parse(raw))))()`;

async function firstRun() {
  const session = await launch();
  try {
    // The mode toggle is enabled once a book is open.
    const openResult = await evaluate(
      session.cdp,
      `window.__LUME_E2E__.openFileByPath(${JSON.stringify(fixture)}).then(() => 'ok', (error) => 'error: ' + error)`,
      { awaitPromise: true },
    );
    assert(openResult === 'ok', `openFileByPath failed: ${openResult}`);
    await waitForValue(
      session.cdp,
      'author chapter rendered',
      `(() => {
        const view = document.querySelector('foliate-view');
        const doc = view?.renderer?.getContents?.()[0]?.doc;
        return !document.querySelector('[data-testid="loading-indicator"]')
          && !!doc?.body?.innerText.includes('LUME_CH1_MARKER')
          && !document.querySelector('[data-testid="mode-toggle-button"]').disabled;
      })()`,
      (value) => value === true,
      30000,
    );

    // Normalize to paginated first (covers stale state from a prior failed run).
    const current = await evaluate(session.cdp, modeButtonExpr);
    if (current !== 'paginated') {
      await evaluate(session.cdp, `document.querySelector('[data-testid="mode-toggle-button"]').click()`);
      await waitForValue(session.cdp, 'paginated mode', modeButtonExpr, (value) => value === 'paginated');
    }
    // Toggle to scrolled through the real UI button.
    await evaluate(session.cdp, `document.querySelector('[data-testid="mode-toggle-button"]').click()`);
    await waitForValue(session.cdp, 'scrolled mode in UI', modeButtonExpr, (value) => value === 'scroll');
    await waitForValue(
      session.cdp,
      'renderer flow=scrolled',
      `document.querySelector('foliate-view')?.renderer?.getAttribute('flow')`,
      (value) => value === 'scrolled',
    );
    await waitForValue(session.cdp, 'scrolled mode in SQLite', storedModeExpr, (value) => value === 'scroll');
    await sleep(300);
    console.log('PASS persistence-run1: toggled UI to scrolled and SQLite stored "scroll"');
  } finally {
    await stop(session);
  }
}

async function secondRun() {
  const session = await launch();
  try {
    // Stored in SQLite from the previous process; the reader applies it when a
    // book is opened again after the restart.
    const stored = await waitForValue(
      session.cdp,
      'scrolled mode persisted in SQLite after process restart',
      storedModeExpr,
      (value) => value === 'scroll',
      15000,
    );
    assert(stored === 'scroll', `SQLite after restart = ${JSON.stringify(stored)}`);

    // Opening a book keeps the restored scrolled mode on the renderer.
    const openResult = await evaluate(
      session.cdp,
      `window.__LUME_E2E__.openFileByPath(${JSON.stringify(fixture)}).then(() => 'ok', (error) => 'error: ' + error)`,
      { awaitPromise: true },
    );
    assert(openResult === 'ok', `openFileByPath failed: ${openResult}`);
    const flow = await waitForValue(
      session.cdp,
      'renderer flow=scrolled after restart',
      `(() => {
        const view = document.querySelector('foliate-view');
        const renderer = view?.renderer;
        const doc = renderer?.getContents?.()[0]?.doc;
        const button = document.querySelector('[data-testid="mode-toggle-button"]');
        return renderer && doc?.body?.innerText.includes('LUME_CH1_MARKER') && button && !button.disabled
          ? { flow: renderer.getAttribute('flow'), mode: button.getAttribute('data-mode') }
          : null;
      })()`,
      (value) => value && value.flow === 'scrolled' && value.mode === 'scroll',
      30000,
    );
    assert(flow.flow === 'scrolled' && flow.mode === 'scroll', `unexpected flow state: ${JSON.stringify(flow)}`);
    console.log('PASS persistence-run2: new process restored scrolled mode and opened the book with flow=scrolled');

    // Reset to the default paginated mode for later runs/specs.
    await evaluate(session.cdp, `document.querySelector('[data-testid="mode-toggle-button"]').click()`);
    await waitForValue(session.cdp, 'paginated reset', modeButtonExpr, (value) => value === 'paginated');
    await waitForValue(session.cdp, 'paginated in SQLite', storedModeExpr, (value) => value === 'paginated');
    await waitForValue(
      session.cdp,
      'renderer flow=paginated reset',
      `document.querySelector('foliate-view')?.renderer?.getAttribute('flow')`,
      (value) => value === 'paginated',
    );
    await sleep(800);
    console.log('PASS persistence-reset: toggled back to paginated (flow=paginated, SQLite "paginated")');
  } finally {
    await stop(session);
  }
}

try {
  if (!existsSync(exePath)) {
    throw new Error(`Debug binary missing: ${exePath}. Run "pnpm tauri build --debug --no-bundle" first.`);
  }
  if (!existsSync(fixture)) throw new Error(`Fixture missing: ${fixture}`);
  await firstRun();
  await secondRun();
} catch (error) {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exit(1);
} finally {
  killLumeProcesses();
}
