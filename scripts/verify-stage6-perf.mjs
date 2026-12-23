// Measures Stage 6 performance targets against the real debug app and fixtures:
//  - Open fixtures/large.epub (~10 MB) in < 2 s
//  - TOC chapter jump on large.epub in < 100 ms
//  - Theme switch on sample-code.epub in < 50 ms without re-running Shiki
//  - In-book search returns first results in < 300 ms on the fixtures
//
// Run with: node scripts/verify-stage6-perf.mjs
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exePath = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const largeFixture = path.join(root, 'fixtures', 'large.epub');
const sampleEpub = path.join(root, 'fixtures', 'sample-code.epub');
const sampleMarkdown = path.join(root, 'fixtures', 'sample-technical.md');
const port = 9566;
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'lume-stage6-perf-'));
const dataDir = path.join(tempRoot, 'data');
const profileDir = path.join(tempRoot, 'profile');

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

async function waitForValue(cdp, label, expression, predicate, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evaluate(cdp, expression, { awaitPromise: true });
      if (predicate(last)) return last;
    } catch (error) {
      last = `error: ${error}`;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}; last value: ${JSON.stringify(last)}`);
}

function rounded(value) {
  return Math.round(value * 10) / 10;
}

async function measureOpen(cdp, fixturePath, marker, fileName) {
  const result = await evaluate(
    cdp,
    `(async () => {
      const started = performance.now();
      await window.__LUME_E2E__.openFileByPath(${JSON.stringify(fixturePath)});
      return await new Promise((resolve, reject) => {
        const deadline = started + 10000;
        const check = () => {
          const view = document.querySelector('foliate-view');
          const doc = view?.renderer?.getContents?.()[0]?.doc;
          const loading = !!document.querySelector('[data-testid="loading-indicator"]');
          const name = document.querySelector('[data-testid="book-name"]')?.textContent ?? null;
          if (
            view &&
            !loading &&
            name === ${JSON.stringify(fileName)} &&
            (doc?.body?.innerText ?? '').includes(${JSON.stringify(marker)})
          ) {
            resolve({
              elapsed: performance.now() - started,
              pages: view.renderer?.pages ?? null,
              chars: doc.body.innerText.length,
            });
            return;
          }
          if (performance.now() > deadline) {
            resolve({ elapsed: performance.now() - started, timeout: true, name, loading, hasView: !!view });
            return;
          }
          setTimeout(check, 0);
        };
        check();
      });
    })()`,
  );
  assert(!result.timeout, `Opening ${fileName} timed out: ${JSON.stringify(result)}`);
  return { ...result, elapsed: rounded(result.elapsed) };
}

async function openToc(cdp) {
  await evaluate(
    cdp,
    `(() => {
      const drawer = document.querySelector('[data-testid="toc-drawer"]');
      if (!drawer) document.querySelector('[data-testid="toc-toggle-button"]').click();
      return true;
    })()`,
  );
  await waitForValue(
    cdp,
    'TOC drawer',
    `!!document.querySelector('[data-testid="toc-drawer"]')`,
    (value) => value === true,
    10000,
  );
}

async function measureTocJump(cdp, chapter) {
  await openToc(cdp);
  return evaluate(
    cdp,
    `(async () => {
      const suffix = '/ch${chapter}.xhtml';
      const buttons = Array.from(document.querySelectorAll('[data-toc-href]'));
      const button =
        buttons.find((el) => (el.getAttribute('data-toc-href') ?? '').endsWith(suffix)) ?? null;
      if (!button) return { missing: true, hrefs: buttons.map((el) => el.getAttribute('data-toc-href')) };
      const marker = 'LUME_LARGE_CHAPTER_${chapter}';
      const started = performance.now();
      button.click();
      return await new Promise((resolve) => {
        const deadline = started + 5000;
        const check = () => {
          const view = document.querySelector('foliate-view');
          const current = view?.renderer?.getContents?.()[0] ?? null;
          const doc = current?.doc ?? null;
          if (
            current?.index === ${chapter - 1} &&
            (doc?.body?.innerText ?? '').includes(marker) &&
            (view?.renderer?.pages ?? 0) > 0
          ) {
            resolve({
              elapsed: performance.now() - started,
              index: current.index,
              pages: view.renderer.pages,
            });
            return;
          }
          if (performance.now() > deadline) {
            resolve({
              elapsed: performance.now() - started,
              timeout: true,
              index: current?.index ?? null,
              pages: view?.renderer?.pages ?? null,
            });
            return;
          }
          setTimeout(check, 0);
        };
        check();
      });
    })()`,
  );
}

async function measureThemeSwitch(cdp, theme) {
  await evaluate(
    cdp,
    `(() => {
      const panel = document.querySelector('[data-testid="reader-settings"]');
      if (!panel) document.querySelector('[data-testid="settings-toggle-button"]').click();
      return true;
    })()`,
  );
  await waitForValue(
    cdp,
    'reader settings panel',
    `!!document.querySelector('[data-testid="reader-settings"]')`,
    (value) => value === true,
    10000,
  );
  const result = await evaluate(
    cdp,
    `(async () => {
      const name = ${JSON.stringify(theme)};
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
      const pre = Array.from(doc.querySelectorAll('pre.shiki')).find((el) =>
        el.textContent.includes('LUME_LONG_LINE_MARKER'),
      );
      const span = pre?.querySelector('code span') ?? null;
      const button = document.querySelector('[data-testid="theme-' + name + '"]');
      if (!button) return { missing: true };
      const shikiCountBefore = doc.querySelectorAll('pre.shiki').length;
      const t0 = performance.now();
      button.click();
      const quick = await new Promise((resolve) => {
        const deadline = t0 + 1000;
        const check = () => {
          if (
            document.documentElement.dataset.theme === name &&
            doc.documentElement.dataset.theme === name
          ) {
            resolve(performance.now() - t0);
            return;
          }
          if (performance.now() > deadline) {
            resolve(-1);
            return;
          }
          setTimeout(check, 0);
        };
        check();
      });
      const samePre = Array.from(doc.querySelectorAll('pre.shiki')).includes(pre);
      const sameSpan = !!span && doc.querySelector('pre.shiki code span') === span && span.isConnected;
      const shikiCountAfter = doc.querySelectorAll('pre.shiki').length;
      return { quick, samePre, sameSpan, shikiCountBefore, shikiCountAfter };
    })()`,
  );
  assert(!result.missing, `theme button ${theme} missing`);
  return { ...result, quick: rounded(result.quick) };
}

async function openSearchPanel(cdp) {
  await evaluate(
    cdp,
    `(() => {
      if (!document.querySelector('[data-testid="search-panel"]')) {
        document.querySelector('[data-testid="search-toggle-button"]').click();
      }
      return true;
    })()`,
  );
  await waitForValue(
    cdp,
    'in-book search panel',
    `!!document.querySelector('[data-testid="search-panel"]')`,
    (value) => value === true,
    10000,
  );
}

async function measureSearch(cdp, query, expectedResultCount = 1) {
  await openSearchPanel(cdp);
  const result = await evaluate(
    cdp,
    `(async () => {
      const input = document.querySelector('[data-testid="inbook-search-input"]');
      if (!input) return { missing: true };
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const started = performance.now();
      setter.call(input, ${JSON.stringify(query)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return await new Promise((resolve) => {
        const deadline = started + 10000;
        const check = () => {
          const count = document.querySelectorAll('[data-testid="inbook-search-result"]').length;
          if (count >= ${expectedResultCount}) {
            resolve({ elapsed: performance.now() - started, count });
            return;
          }
          if (performance.now() > deadline) {
            resolve({ elapsed: performance.now() - started, timeout: true, count });
            return;
          }
          setTimeout(check, 0);
        };
        check();
      });
    })()`,
  );
  assert(!result.missing && !result.timeout, `Search "${query}" failed: ${JSON.stringify(result)}`);
  return { ...result, elapsed: rounded(result.elapsed) };
}

async function closeSearchPanel(cdp) {
  await evaluate(
    cdp,
    `(() => {
      const close = document.querySelector('[data-testid="search-close-button"]');
      if (close) close.click();
      return true;
    })()`,
  );
  await waitForValue(
    cdp,
    'search panel closed',
    `!document.querySelector('[data-testid="search-panel"]')`,
    (value) => value === true,
    10000,
  );
}

async function waitForReader(cdp, marker, fileName) {
  await waitForValue(
    cdp,
    `reader ready for ${fileName}`,
    `(() => {
      const view = document.querySelector('foliate-view');
      const doc = view?.renderer?.getContents?.()[0]?.doc;
      return {
        hasView: !!view,
        loading: !!document.querySelector('[data-testid="loading-indicator"]'),
        name: document.querySelector('[data-testid="book-name"]')?.textContent ?? null,
        hasMarker: (doc?.body?.innerText ?? '').includes(${JSON.stringify(marker)}),
      };
    })()`,
    (value) =>
      value && value.hasView && !value.loading && value.name === fileName && value.hasMarker,
    60000,
  );
}

async function waitForMarkdown(cdp, marker, fileName) {
  await waitForValue(
    cdp,
    `markdown ready for ${fileName}`,
    `(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
      const article = root?.querySelector('[data-testid="markdown-content"]');
      return {
        loading: !!document.querySelector('[data-testid="loading-indicator"]'),
        name: document.querySelector('[data-testid="book-name"]')?.textContent ?? null,
        hasMarker: (article?.innerText ?? '').includes(${JSON.stringify(marker)}),
      };
    })()`,
    (value) => value && !value.loading && value.name === fileName && value.hasMarker,
    60000,
  );
}

killLumeProcesses();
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

let cdp;
try {
  assert(existsSync(exePath), `Debug binary missing: ${exePath}`);
  const page = await waitForPage(60000);
  cdp = await connectCdp(page.webSocketDebuggerUrl);
  await waitForValue(
    cdp,
    'library shell',
    `document.readyState === 'complete' && !!window.__LUME_E2E__ && !!document.querySelector('[data-testid="library-view"]')`,
    (value) => value === true,
    30000,
  );

  const openLarge = await measureOpen(cdp, largeFixture, 'LUME_LARGE_CHAPTER_1', 'large.epub');
  await waitForReader(cdp, 'LUME_LARGE_CHAPTER_1', 'large.epub');

  const tocTimings = [];
  for (const chapter of [2, 20, 35, 10, 1]) {
    const jump = await measureTocJump(cdp, chapter);
    assert(!jump.missing && !jump.timeout, `TOC jump to chapter ${chapter} failed: ${JSON.stringify(jump)}`);
    tocTimings.push(rounded(jump.elapsed));
  }

  const largeSearch = await measureSearch(cdp, 'LUME_LARGE_C1_MARKER_80');
  await closeSearchPanel(cdp);

  await evaluate(cdp, `window.__LUME_E2E__.openFileByPath(${JSON.stringify(sampleEpub)})`);
  await waitForReader(cdp, 'LUME_CH1_MARKER', 'sample-code.epub');

  const sampleSearch = await measureSearch(cdp, 'LUME_CH3_MARKER');
  await closeSearchPanel(cdp);

  // Move to chapter 2 so sample-code has Shiki-highlighted code blocks for the theme switch test.
  await openToc(cdp);
  await evaluate(
    cdp,
    `document.querySelector('[data-toc-href$="/ch2.xhtml"]').click()`,
  );
  await waitForReader(cdp, 'LUME_CH2_MARKER', 'sample-code.epub');
  await waitForValue(
    cdp,
    'highlighted code block',
    `(() => {
      const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
      return (doc?.querySelectorAll?.('pre.shiki')?.length ?? 0) >= 2;
    })()`,
    (value) => value === true,
    20000,
  );
  const theme = await measureThemeSwitch(cdp, 'dark');

  await evaluate(cdp, `window.__LUME_E2E__.openFileByPath(${JSON.stringify(sampleMarkdown)})`);
  await waitForMarkdown(cdp, 'Lume Technical Sample', 'sample-technical.md');
  const markdownSearch = await measureSearch(cdp, 'The image lives at');

  const results = {
    openLargeMs: openLarge.elapsed,
    tocJumpMs: tocTimings,
    tocJumpMaxMs: Math.max(...tocTimings),
    themeSwitchMs: theme.quick,
    themeSamePre: theme.samePre,
    themeSameSpan: theme.sameSpan,
    themeShikiCountBefore: theme.shikiCountBefore,
    themeShikiCountAfter: theme.shikiCountAfter,
    searchLargeMs: largeSearch.elapsed,
    searchSampleEpubMs: sampleSearch.elapsed,
    searchSampleMarkdownMs: markdownSearch.elapsed,
  };
  console.log(JSON.stringify(results, null, 2));

  assert(openLarge.elapsed < 2000, `large.epub open took ${openLarge.elapsed} ms (target < 2000 ms)`);
  assert(
    results.tocJumpMaxMs < 100,
    `TOC jump max took ${results.tocJumpMaxMs} ms (target < 100 ms): ${JSON.stringify(tocTimings)}`,
  );
  assert(theme.quick < 50, `theme switch took ${theme.quick} ms (target < 50 ms)`);
  assert(theme.samePre && theme.sameSpan, 'theme switch re-ran Shiki (highlight DOM nodes changed)');
  assert(
    theme.shikiCountBefore === theme.shikiCountAfter,
    'theme switch changed the number of highlighted code blocks',
  );
  for (const [label, timing] of [
    ['large.epub', largeSearch.elapsed],
    ['sample-code.epub', sampleSearch.elapsed],
    ['sample-technical.md', markdownSearch.elapsed],
  ]) {
    assert(timing < 300, `in-book search on ${label} took ${timing} ms (target < 300 ms)`);
  }
  console.log('Stage 6 performance targets PASS');
} finally {
  try {
    cdp?.close();
  } catch {
    // ignore
  }
  try {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } catch {
    // ignore
  }
  await sleep(500);
  killLumeProcesses();
  try {
    rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}
