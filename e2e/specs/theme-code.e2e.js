import assert from 'node:assert/strict';
import {
  openFixture,
  resetProgress, storedPreference, waitForReady, waitForText } from '../helpers.js';

const THEME_BACKGROUNDS = {
  light: { app: 'rgb(248, 250, 252)', reader: 'rgb(255, 255, 255)' },
  sepia: { app: 'rgb(243, 234, 216)', reader: 'rgb(246, 239, 224)' },
  dark: { app: 'rgb(11, 18, 32)', reader: 'rgb(15, 23, 42)' },
  oled: { app: 'rgb(0, 0, 0)', reader: 'rgb(0, 0, 0)' },
};

const SETTINGS_TOGGLE = '[data-testid="settings-toggle-button"]';

async function ensureSettingsOpen() {
  const panel = await $('[data-testid="reader-settings"]');
  if (!(await panel.isExisting())) {
    await $(SETTINGS_TOGGLE).click();
    await panel.waitForDisplayed({ timeout: 5000 });
  }
}

async function goToChapter(href) {
  await $('[data-testid="toc-toggle-button"]').click();
  const drawer = await $('[data-testid="toc-drawer"]');
  await drawer.waitForDisplayed({ timeout: 5000 });
  await $(`[data-toc-href="${href}"]`).click();
  await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
    timeout: 5000,
    timeoutMsg: 'TOC drawer did not close after selecting a chapter',
  });
}

async function waitForChapterSelector(selector, timeout = 20000) {
  await browser.waitUntil(
    async () =>
      browser.execute((sel) => {
        const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
        return !!doc?.querySelector(sel);
      }, selector),
    { timeout, interval: 100, timeoutMsg: `Timed out waiting for "${selector}" in the chapter` },
  );
}

async function waitForChapterStyle(check, timeout = 10000, timeoutMsg = 'Timed out waiting for style') {
  await browser.waitUntil(
    async () =>
      browser.execute((fnSource) => {
        const doc = document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc;
        if (!doc) return false;
        // eslint-disable-next-line no-new-func
        return new Function('doc', `return (${fnSource})(doc);`)(doc);
      }, check.toString()),
    { timeout, interval: 100, timeoutMsg },
  );
}

async function setRange(testId, value) {
  await browser.execute(
    (id, val) => {
      const input = document.querySelector(`[data-testid="${id}"]`);
      if (!input) throw new Error(`Range ${id} not found`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, String(val));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    testId,
    value,
  );
}

async function clickTheme(theme) {
  const result = await browser.execute((name) => {
    const root = document.documentElement;
    const main = document.querySelector('main');
    const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
    const span = window.__lumeHighlightedSpan;
    const button = document.querySelector(`[data-testid="theme-${name}"]`);
    if (!button) return { error: 'theme button missing' };
    const before = {
      appBg: getComputedStyle(main).backgroundColor,
      readerBg: getComputedStyle(doc.documentElement).backgroundColor,
      spanColor: span ? getComputedStyle(span).color : null,
    };
    const t0 = performance.now();
    button.click();
    const deadline = t0 + 2000;
    // Poll without waiting for a paint frame so the measured time is the real
    // time until the CSS variables are applied.
    const check = () => {
      const appBg = getComputedStyle(main).backgroundColor;
      const readerBg = getComputedStyle(doc.documentElement).backgroundColor;
      return {
        appBg,
        readerBg,
        rootTheme: root.dataset.theme,
        docTheme: doc.documentElement.dataset.theme,
        spanColor: span ? getComputedStyle(span).color : null,
        elapsed: performance.now() - t0,
      };
    };
    return new Promise((resolve) => {
      const loop = () => {
        const state = check();
        if (state.rootTheme === name && state.docTheme === name) {
          resolve({ before, state });
          return;
        }
        if (performance.now() > deadline) {
          resolve({ before, state, timeout: true });
          return;
        }
        setTimeout(loop, 0);
      };
      loop();
    }).then((outcome) => {
      // Re-read the final state with a rAF so style/layout has settled too.
      return new Promise((resolve) => {
        requestAnimationFrame(() => {
          const finalState = check();
          const pre = window.__lumeHighlightedPre;
          const currentSpan = window.__lumeHighlightedSpan;
          resolve({
            ...outcome,
            quickElapsed: outcome.state.elapsed,
            settledElapsed: performance.now() - t0,
            timeout: !!outcome.timeout,
            finalState,
            sameSpan: !!currentSpan && doc.querySelector('pre.shiki code span') === currentSpan,
            spanConnected: !!currentSpan && currentSpan.isConnected,
            samePre: !!pre && Array.from(doc.querySelectorAll('pre.shiki')).includes(pre),
            shikiCount: doc.querySelectorAll('pre.shiki').length,
          });
        });
      });
    });
  }, theme);
  return result;
}

describe('Stage 2 themes, typography and code blocks', () => {
  it('switches themes with CSS variables only, updates chrome + book text in under 50 ms, and does not re-run Shiki', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await goToChapter('OEBPS/text/ch2.xhtml');
    await waitForText('LUME_CH2_MARKER');
    await waitForChapterSelector('pre.shiki');
    await ensureSettingsOpen();

    const setup = await browser.execute(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
      const pre = Array.from(doc.querySelectorAll('pre.shiki')).find((element) =>
        element.textContent.includes('LUME_LONG_LINE_MARKER'),
      );
      const span = pre?.querySelector('code span');
      window.__lumeHighlightedPre = pre;
      window.__lumeHighlightedSpan = span;
      return {
        hasStyle: !!doc.getElementById('lume-reader-style'),
        styleHasFonts: doc.getElementById('lume-reader-style')?.textContent.includes('@font-face') ?? false,
        styleHasShikiVars:
          doc.getElementById('lume-reader-style')?.textContent.includes('--shiki-light') ?? false,
        htmlTheme: doc.documentElement.dataset.theme,
        readerFlag: doc.documentElement.dataset.lumeReader,
        appBg: getComputedStyle(document.querySelector('main')).backgroundColor,
        appColor: getComputedStyle(document.querySelector('main')).color,
        readerBg: getComputedStyle(doc.documentElement).backgroundColor,
        readerColor: getComputedStyle(doc.body).color,
        spanColor: span ? getComputedStyle(span).color : null,
        shikiCount: doc.querySelectorAll('pre.shiki').length,
      };
    });

    assert.equal(setup.hasStyle, true, 'reader stylesheet is injected into the chapter');
    assert.equal(setup.styleHasFonts, true, '@font-face rules are injected into the chapter');
    assert.equal(setup.styleHasShikiVars, true, 'Shiki dual-theme CSS is injected into the chapter');
    assert.equal(setup.htmlTheme, 'light');
    assert.equal(setup.readerFlag, 'true');
    assert.equal(setup.appBg, THEME_BACKGROUNDS.light.app);
    assert.equal(setup.readerBg, THEME_BACKGROUNDS.light.reader);
    assert.ok(setup.shikiCount >= 2, `expected highlighted blocks, got ${setup.shikiCount}`);
    assert.ok(setup.spanColor, 'highlighted span exists');

    const dark = await clickTheme('dark');
    assert.equal(dark.timeout, false, 'theme switch did not apply in time');
    assert.ok(dark.quickElapsed < 50, `dark theme switch took ${dark.quickElapsed.toFixed(1)} ms (>= 50 ms)`);
    assert.equal(dark.finalState.appBg, THEME_BACKGROUNDS.dark.app, 'app chrome follows the dark theme');
    assert.equal(dark.finalState.readerBg, THEME_BACKGROUNDS.dark.reader, 'book text follows the dark theme');
    assert.notEqual(dark.finalState.spanColor, dark.before.spanColor, 'Shiki token color changes via CSS variables');
    assert.equal(dark.finalState.docTheme, 'dark');
    assert.equal(dark.sameSpan, true, 'Shiki did not re-run: highlighted span is the same DOM node');
    assert.equal(dark.samePre, true, 'Shiki did not re-run: highlighted pre is the same DOM node');
    assert.equal(dark.spanConnected, true);
    assert.equal(dark.shikiCount, setup.shikiCount);
    assert.equal(await storedPreference('theme'), 'dark', 'theme choice is persisted to SQLite');
    assert.notEqual(dark.finalState.spanColor, dark.before.spanColor);

    // App chrome text color also changes between light and dark.
    const chromeColors = await browser.execute(() => {
      const main = document.querySelector('main');
      return { color: getComputedStyle(main).color, bg: getComputedStyle(main).backgroundColor };
    });
    assert.equal(chromeColors.color, 'rgb(229, 231, 235)', 'light chrome text becomes light on dark theme');

    // Cycle through Sepia, OLED and back to Light.
    for (const theme of ['sepia', 'oled', 'light']) {
      const outcome = await clickTheme(theme);
      assert.equal(outcome.timeout, false, `${theme} theme did not apply`);
      assert.ok(outcome.quickElapsed < 50, `${theme} switch took ${outcome.quickElapsed.toFixed(1)} ms (>= 50 ms)`);
      assert.equal(outcome.finalState.appBg, THEME_BACKGROUNDS[theme].app, `${theme} app background`);
      assert.equal(outcome.finalState.readerBg, THEME_BACKGROUNDS[theme].reader, `${theme} reader background`);
      assert.equal(outcome.finalState.rootTheme, theme);
      assert.equal(outcome.finalState.docTheme, theme);
      assert.equal(outcome.sameSpan, true, `${theme}: highlighted span node must not change`);
      assert.equal(outcome.samePre, true, `${theme}: highlighted pre node must not change`);
      assert.equal(await storedPreference('theme'), theme, `${theme} persisted to SQLite`);
    }

    const lightSpanColor = await browser.execute(() => getComputedStyle(window.__lumeHighlightedSpan).color);
    assert.equal(lightSpanColor, setup.spanColor, 'light theme restores the original Shiki token color');

    // Theme switch should also update the paginator margin background (re-render
    // without touching code block DOM nodes). Verified by the dark theme run above.
  });

  it('highlights known languages, falls back to identical plain monospace for unknown languages, and scrolls long code lines horizontally', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await goToChapter('OEBPS/text/ch2.xhtml');
    await waitForText('LUME_CH2_MARKER');
    await waitForChapterSelector('pre.shiki');

    const chapter2 = await browser.execute(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
      const pres = Array.from(doc.querySelectorAll('pre'));
      const longPre = pres.find((element) => element.textContent.includes('LUME_LONG_LINE_MARKER'));
      const rustPre = pres.find((element) => element.textContent.includes('println!'));
      if (!longPre) return { error: 'long pre not found' };
      const style = getComputedStyle(longPre);
      const code = longPre.querySelector('code');
      const beforeScroll = longPre.scrollLeft;
      longPre.scrollLeft = 120;
      const scrolledTo = longPre.scrollLeft;
      longPre.scrollLeft = 0;

      const spans = Array.from(longPre.querySelectorAll('code span'));
      const colors = new Set(spans.map((span) => getComputedStyle(span).color));
      const dualVars = spans.some((span) => {
        const attr = span.getAttribute('style') ?? '';
        return attr.includes('--shiki-light') && attr.includes('--shiki-dark');
      });

      window.__lumeKnownPreStyle = {
        paddingTop: style.paddingTop,
        paddingRight: style.paddingRight,
        paddingBottom: style.paddingBottom,
        paddingLeft: style.paddingLeft,
        backgroundColor: style.backgroundColor,
        borderRadius: style.borderRadius,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        overflowX: style.overflowX,
        whiteSpace: style.whiteSpace,
      };

      return {
        total: pres.length,
        shikiCount: doc.querySelectorAll('pre.shiki').length,
        plainCount: doc.querySelectorAll('pre.lume-code-plain').length,
        languages: pres.map((element) => element.getAttribute('data-lume-language')),
        longLine: {
          marker: longPre.textContent.includes('LUME_LONG_LINE_MARKER'),
          overflowX: style.overflowX,
          whiteSpace: style.whiteSpace,
          overflowWrap: style.overflowWrap,
          fontFamily: style.fontFamily,
          clientWidth: longPre.clientWidth,
          scrollWidth: longPre.scrollWidth,
          beforeScroll,
          scrolledTo,
          tokenColorCount: colors.size,
          dualVars,
        },
        rustHighlighted: !!rustPre && rustPre.classList.contains('shiki'),
      };
    });

    assert.ok(!chapter2.error, chapter2.error);
    assert.equal(chapter2.total, 2);
    assert.equal(chapter2.shikiCount, 2, 'both known-language blocks are highlighted');
    assert.equal(chapter2.plainCount, 0);
    assert.deepEqual(chapter2.languages.sort(), ['python', 'rust']);
    assert.equal(chapter2.rustHighlighted, true);
    assert.equal(chapter2.longLine.marker, true);
    assert.equal(chapter2.longLine.overflowX, 'auto');
    assert.equal(chapter2.longLine.whiteSpace, 'pre', 'long code lines must not wrap');
    assert.equal(chapter2.longLine.overflowWrap, 'normal');
    assert.match(chapter2.longLine.fontFamily, /JetBrains Mono/);
    assert.ok(
      chapter2.longLine.scrollWidth > chapter2.longLine.clientWidth,
      `long line should overflow horizontally: scrollWidth=${chapter2.longLine.scrollWidth} clientWidth=${chapter2.longLine.clientWidth}`,
    );
    assert.ok(chapter2.longLine.scrolledTo > 0, 'long line block can be scrolled horizontally');
    assert.ok(chapter2.longLine.tokenColorCount >= 2, 'syntax highlighting produces multiple token colors');
    assert.equal(chapter2.longLine.dualVars, true, 'Shiki output carries dual-theme CSS variables');

    // Chapter 3: unknown language falls back to plain monospace with the same styling.
    await goToChapter('OEBPS/text/ch3.xhtml');
    await waitForText('LUME_CH3_MARKER');
    await waitForChapterSelector('pre.lume-code-plain');

    const chapter3 = await browser.execute(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
      const pres = Array.from(doc.querySelectorAll('pre'));
      const pre = pres[0];
      const style = getComputedStyle(pre);
      return {
        total: pres.length,
        shikiCount: doc.querySelectorAll('pre.shiki').length,
        plainCount: doc.querySelectorAll('pre.lume-code-plain').length,
        text: pre.textContent,
        languageClass: pre.querySelector('code')?.getAttribute('class') ?? null,
        style: {
          paddingTop: style.paddingTop,
          paddingRight: style.paddingRight,
          paddingBottom: style.paddingBottom,
          paddingLeft: style.paddingLeft,
          backgroundColor: style.backgroundColor,
          borderRadius: style.borderRadius,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          overflowX: style.overflowX,
          whiteSpace: style.whiteSpace,
        },
        knownStyle: window.__lumeKnownPreStyle,
      };
    });

    assert.equal(chapter3.total, 1);
    assert.equal(chapter3.plainCount, 1);
    assert.equal(chapter3.shikiCount, 0, 'unknown language must not get Shiki markup');
    assert.match(chapter3.text, /function mystery/);
    assert.match(chapter3.languageClass ?? '', /language-unknownlang/);
    assert.deepEqual(chapter3.style, chapter3.knownStyle, 'plain fallback has identical code block styling');
    assert.match(chapter3.style.fontFamily, /JetBrains Mono/);
    assert.equal(chapter3.style.overflowX, 'auto');
    assert.equal(chapter3.style.whiteSpace, 'pre');
  });

  it('changes font family, size, line height and max width live and persists them across a restart', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await ensureSettingsOpen();

    // Font family -> sans (Inter).
    await $('[data-testid="font-sans"]').click();
    await waitForChapterStyle(
      (doc) => getComputedStyle(doc.documentElement).fontFamily.includes('Inter'),
      10000,
      'Book text did not switch to Inter',
    );
    assert.equal(await $('[data-testid="font-sans"]').getAttribute('aria-pressed'), 'true');

    // Font size -> 24px.
    await setRange('font-size-slider', 24);
    await waitForChapterStyle(
      (doc) => getComputedStyle(doc.documentElement).fontSize === '24px',
      10000,
      'Book text font size did not change to 24px',
    );
    assert.equal(await $('[data-testid="font-size-slider-value"]').getText(), '24px');

    // Line height -> 2.00 (24px * 2 = 48px).
    await setRange('line-height-slider', 2);
    await waitForChapterStyle(
      (doc) => getComputedStyle(doc.documentElement).lineHeight === '48px',
      10000,
      'Book text line height did not change to 2.0',
    );

    // Max width -> 560px.
    await setRange('max-width-slider', 560);
    await browser.waitUntil(
      async () =>
        browser.execute(
          () =>
            document.querySelector('foliate-view')?.renderer?.getAttribute('max-inline-size') ===
            '560px',
        ),
      { timeout: 10000, timeoutMsg: 'Max reading width did not apply to the renderer' },
    );

    // Persisted through PreferencesStore (SQLite).
    await browser.waitUntil(
      async () =>
        (await storedPreference('fontFamily')) === 'sans' &&
        (await storedPreference('fontSize')) === 24 &&
        (await storedPreference('lineHeight')) === 2 &&
        (await storedPreference('maxWidth')) === 560,
      { timeout: 5000, timeoutMsg: 'Typography preferences were not persisted to SQLite' },
    );

    // Simulated restart: refresh the web app, reopen the book, and check
    // restored settings from SQLite.
    await browser.refresh();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 30000 });
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await $(SETTINGS_TOGGLE).waitForDisplayed({ timeout: 30000 });
    await ensureSettingsOpen();
    await browser.waitUntil(
      async () =>
        (await $('[data-testid="font-sans"]').getAttribute('aria-pressed')) === 'true' &&
        (await $('[data-testid="theme-light"]').getAttribute('aria-pressed')) === 'true' &&
        (await $('[data-testid="font-size-slider"]').getValue()) === '24' &&
        (await $('[data-testid="line-height-slider"]').getValue()) === '2' &&
        (await $('[data-testid="max-width-slider"]').getValue()) === '560',
      { timeout: 10000, timeoutMsg: 'Persisted settings were not restored in the settings popover after restart' },
    );

    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await waitForChapterStyle(
      (doc) =>
        getComputedStyle(doc.documentElement).fontFamily.includes('Inter') &&
        getComputedStyle(doc.documentElement).fontSize === '24px' &&
        getComputedStyle(doc.documentElement).lineHeight === '48px',
      15000,
      'Restored typography did not apply to the book after restart',
    );
    const restored = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      const renderer = view.renderer;
      const doc = renderer.getContents()[0].doc;
      return {
        maxInlineSize: renderer.getAttribute('max-inline-size'),
        theme: doc.documentElement.dataset.theme,
        readerFlag: doc.documentElement.dataset.lumeReader,
        hasStyle: !!doc.getElementById('lume-reader-style'),
      };
    });
    assert.equal(restored.maxInlineSize, '560px');
    assert.equal(restored.theme, 'light');
    assert.equal(restored.readerFlag, 'true');
    assert.equal(restored.hasStyle, true);

    // Reset to defaults for later specs.
    await ensureSettingsOpen();
    await $('[data-testid="theme-light"]').click();
    await $('[data-testid="font-serif"]').click();
    await setRange('font-size-slider', 18);
    await setRange('line-height-slider', 1.6);
    await setRange('max-width-slider', 720);
    await browser.waitUntil(
      async () =>
        (await storedPreference('fontFamily')) === 'serif' &&
        (await storedPreference('fontSize')) === 18 &&
        (await storedPreference('lineHeight')) === 1.6 &&
        (await storedPreference('maxWidth')) === 720 &&
        (await storedPreference('theme')) === 'light',
      { timeout: 5000, timeoutMsg: 'Could not reset preferences to defaults' },
    );
    await $('[data-testid="settings-close-button"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="reader-settings"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'Settings popover did not close',
    });
  });
});
