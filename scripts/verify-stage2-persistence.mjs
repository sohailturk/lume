// Verifies Stage 2 reader preferences (theme, font family, font size, line
// height, max width) persist across a real app restart (two separate lume.exe
// processes) using the debug binary and its normal WebView2 profile.
//
// Run with: node scripts/verify-stage2-persistence.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const fixture = path.join(root, 'fixtures', 'sample-code.epub');
const port = 9452;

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

async function clickTestId(cdp, testId) {
  const result = await evaluate(
    cdp,
    `(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return 'missing'; el.click(); return 'ok'; })()`,
  );
  assert(result === 'ok', `click ${testId} failed: ${result}`);
  await sleep(100);
}

async function setSlider(cdp, testId, value) {
  const result = await evaluate(
    cdp,
    `(() => {
      const input = document.querySelector('[data-testid="${testId}"]');
      if (!input) return 'missing';
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '${value}');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })()`,
  );
  assert(result === 'ok', `set slider ${testId} failed: ${result}`);
  await sleep(100);
}

async function openSettings(cdp) {
  const result = await evaluate(cdp, 'window.__lumeOpenSettings()', { awaitPromise: true });
  assert(result === true, `openSettings failed: ${result}`);
  await waitForValue(
    cdp,
    'settings panel buttons',
    `!!document.querySelector('[data-testid="theme-light"]')`,
    (value) => value === true,
    10000,
  );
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
    `document.readyState === 'complete' && !!window.__LUME_E2E__ && !!document.querySelector('[data-testid="settings-toggle-button"], [data-testid="library-view"]') && document.querySelector('main')?.dataset.preferencesHydrated === 'true'`,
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
  window.__lumeSetRange = (id, value) => {
    const input = document.querySelector('[data-testid="' + id + '"]');
    if (!input) throw new Error('range missing: ' + id);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.__lumeOpenSettings = () => new Promise((resolve) => {
    const hasPanel = () => !!document.querySelector('[data-testid="reader-settings"]');
    if (!hasPanel()) document.querySelector('[data-testid="settings-toggle-button"]').click();
    const check = () => {
      if (hasPanel()) resolve(true);
      else setTimeout(check, 10);
    };
    check();
  });
  window.__lumeOpenBook = (p) => window.__LUME_E2E__.openFileByPath(p).then(() => 'ok', (error) => 'error: ' + error);
  window.__lumeStored = async (key) => {
    const raw = await window.__TAURI_INTERNALS__.invoke('get_preference', { key });
    return raw == null ? null : JSON.parse(raw);
  };
  window.__lumeChapter = () => {
    const view = document.querySelector('foliate-view');
    const renderer = view?.renderer;
    const doc = renderer?.getContents?.()[0]?.doc;
    return { view, renderer, doc };
  };
`;

const settingsSnapshotExpr = `(async () => {
  const pressed = (id) => document.querySelector('[data-testid="' + id + '"]')?.getAttribute('aria-pressed');
  const val = (id) => document.querySelector('[data-testid="' + id + '"]')?.value;
  return {
    settingsOpen: !!document.querySelector('[data-testid="reader-settings"]'),
    themeLight: pressed('theme-light'),
    themeDark: pressed('theme-dark'),
    fontSans: pressed('font-sans'),
    fontSerif: pressed('font-serif'),
    fontSize: val('font-size-slider'),
    lineHeight: val('line-height-slider'),
    maxWidth: val('max-width-slider'),
    stored: {
      theme: await window.__lumeStored('theme'),
      fontFamily: await window.__lumeStored('fontFamily'),
      fontSize: await window.__lumeStored('fontSize'),
      lineHeight: await window.__lumeStored('lineHeight'),
      maxWidth: await window.__lumeStored('maxWidth'),
    },
  };
})()`;

const chapterSnapshotExpr = `(() => {
  const { renderer, doc } = window.__lumeChapter();
  if (!doc) return null;
  const html = getComputedStyle(doc.documentElement);
  return {
    ready: !document.querySelector('[data-testid="loading-indicator"]') && doc.body.innerText.includes('LUME_CH1_MARKER'),
    maxInlineSize: renderer?.getAttribute('max-inline-size'),
    htmlTheme: doc.documentElement.dataset.theme,
    readerFlag: doc.documentElement.dataset.lumeReader,
    hasStyle: !!doc.getElementById('lume-reader-style'),
    fontFamily: html.fontFamily,
    fontSize: html.fontSize,
    lineHeight: html.lineHeight,
    background: html.backgroundColor,
    color: html.color,
    appBg: getComputedStyle(document.querySelector('main')).backgroundColor,
  };
})()`;

async function firstRun() {
  const session = await launch();
  try {
    await evaluate(session.cdp, EXPORT_HELPERS);
    const openResult = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(fixture)})`, {
      awaitPromise: true,
    });
    assert(openResult === 'ok', `openFileByPath failed: ${openResult}`);
    await waitForValue(
      session.cdp,
      'chapter rendered',
      chapterSnapshotExpr,
      (value) => value && value.ready,
      30000,
    );

    // Normalize to defaults first (covers stale state from an earlier run).
    await openSettings(session.cdp);
    await clickTestId(session.cdp, 'theme-light');
    await clickTestId(session.cdp, 'font-serif');
    await setSlider(session.cdp, 'font-size-slider', 18);
    await setSlider(session.cdp, 'line-height-slider', 1.6);
    await setSlider(session.cdp, 'max-width-slider', 720);
    await waitForValue(
      session.cdp,
      'defaults applied',
      settingsSnapshotExpr,
      // A preference left at its default is not written to storage, so the
      // stored value may be null while the UI (and effective state) is default.
      (s) =>
        s.themeLight === 'true' &&
        s.fontSerif === 'true' &&
        s.fontSize === '18' &&
        s.lineHeight === '1.6' &&
        s.maxWidth === '720' &&
        (s.stored.theme === 'light') &&
        (s.stored.fontFamily === 'serif' || s.stored.fontFamily === null) &&
        (s.stored.fontSize === 18 || s.stored.fontSize === null) &&
        (s.stored.lineHeight === 1.6 || s.stored.lineHeight === null) &&
        (s.stored.maxWidth === 720 || s.stored.maxWidth === null),
    );

    // Apply Stage 2 settings through the real settings UI.
    await openSettings(session.cdp);
    await clickTestId(session.cdp, 'theme-dark');
    await clickTestId(session.cdp, 'font-sans');
    await setSlider(session.cdp, 'font-size-slider', 24);
    await setSlider(session.cdp, 'line-height-slider', 2);
    await setSlider(session.cdp, 'max-width-slider', 560);

    const ui = await waitForValue(
      session.cdp,
      'dark theme + custom typography applied',
      settingsSnapshotExpr,
      (s) =>
        s.themeDark === 'true' &&
        s.fontSans === 'true' &&
        s.fontSize === '24' &&
        s.lineHeight === '2' &&
        s.maxWidth === '560' &&
        s.stored.theme === 'dark' &&
        s.stored.fontFamily === 'sans' &&
        s.stored.fontSize === 24 &&
        s.stored.lineHeight === 2 &&
        s.stored.maxWidth === 560,
    );
    assert(ui.stored.theme === 'dark', 'theme not stored');

    const chapter = await waitForValue(
      session.cdp,
      'chapter reflects dark theme and custom typography',
      chapterSnapshotExpr,
      (c) =>
        c &&
        c.htmlTheme === 'dark' &&
        c.fontFamily.includes('Inter') &&
        c.fontSize === '24px' &&
        c.lineHeight === '48px' &&
        c.maxInlineSize === '560px' &&
        c.appBg === 'rgb(11, 18, 32)' &&
        c.background === 'rgb(15, 23, 42)',
      20000,
    );
    assert(chapter.hasStyle === true, 'reader stylesheet missing in iframe');
    await sleep(300);
    console.log(
      'PASS stage2-run1: set dark theme, Inter, 24px, line-height 2, max-width 560px through the UI; chapter and SQLite updated',
    );
  } finally {
    await stop(session);
  }
}

async function secondRun() {
  const session = await launch();
  try {
    await evaluate(session.cdp, EXPORT_HELPERS);
    // Reopen the book on a brand-new process; preferences must come from SQLite.
    const reopened = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(fixture)})`, {
      awaitPromise: true,
    });
    assert(reopened === 'ok', `openFileByPath failed: ${reopened}`);
    await waitForValue(session.cdp, 'chapter rendered', chapterSnapshotExpr, (value) => value && value.ready, 30000);
    await openSettings(session.cdp);
    const restored = await waitForValue(
      session.cdp,
      'restored settings in UI after process restart',
      settingsSnapshotExpr,
      (s) =>
        s.themeDark === 'true' &&
        s.fontSans === 'true' &&
        s.fontSize === '24' &&
        s.lineHeight === '2' &&
        s.maxWidth === '560' &&
        s.stored.theme === 'dark' &&
        s.stored.fontFamily === 'sans',
      15000,
    );
    assert(restored.themeDark === 'true', 'dark theme not restored');

    const openResult = await evaluate(session.cdp, `window.__lumeOpenBook(${JSON.stringify(fixture)})`, {
      awaitPromise: true,
    });
    assert(openResult === 'ok', `openFileByPath failed: ${openResult}`);
    const chapter = await waitForValue(
      session.cdp,
      'new process applies restored settings to the book',
      chapterSnapshotExpr,
      (c) =>
        c &&
        c.ready &&
        c.htmlTheme === 'dark' &&
        c.fontFamily.includes('Inter') &&
        c.fontSize === '24px' &&
        c.lineHeight === '48px' &&
        c.maxInlineSize === '560px' &&
        c.background === 'rgb(15, 23, 42)' &&
        c.appBg === 'rgb(11, 18, 32)',
      30000,
    );
    assert(chapter.hasStyle === true, 'reader stylesheet missing in iframe after restart');
    console.log(
      'PASS stage2-run2: new process restored dark theme + Inter 24px/2.0/560px in the settings UI and applied them to the book',
    );

    // Reset to defaults for later runs.
    await openSettings(session.cdp);
    await clickTestId(session.cdp, 'theme-light');
    await clickTestId(session.cdp, 'font-serif');
    await setSlider(session.cdp, 'font-size-slider', 18);
    await setSlider(session.cdp, 'line-height-slider', 1.6);
    await setSlider(session.cdp, 'max-width-slider', 720);
    await waitForValue(
      session.cdp,
      'defaults restored after reset',
      settingsSnapshotExpr,
      (s) =>
        s.themeLight === 'true' &&
        s.fontSerif === 'true' &&
        s.fontSize === '18' &&
        s.lineHeight === '1.6' &&
        s.maxWidth === '720' &&
        s.stored.theme === 'light' &&
        (s.stored.fontFamily === 'serif' || s.stored.fontFamily === null) &&
        (s.stored.fontSize === 18 || s.stored.fontSize === null) &&
        (s.stored.lineHeight === 1.6 || s.stored.lineHeight === null) &&
        (s.stored.maxWidth === 720 || s.stored.maxWidth === null),
    );
    await waitForValue(
      session.cdp,
      'chapter returns to light defaults',
      chapterSnapshotExpr,
      (c) =>
        c &&
        c.htmlTheme === 'light' &&
        c.fontFamily.includes('Source Serif 4') &&
        c.fontSize === '18px' &&
        c.lineHeight === '28.8px' &&
        c.maxInlineSize === '720px',
      20000,
    );
    await sleep(800);
    console.log('PASS stage2-reset: restored light theme and default typography');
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
