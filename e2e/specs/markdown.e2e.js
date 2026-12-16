import assert from 'node:assert/strict';
import {
  markdownSnapshot,
  openFixture,
  resetProgress,
  storedPreference,
  waitForMarkdownReady,
} from '../helpers.js';

const SETTINGS_TOGGLE = '[data-testid="settings-toggle-button"]';
const READER_BG = {
  light: 'rgb(255, 255, 255)',
  dark: 'rgb(15, 23, 42)',
};

async function ensureSettingsOpen() {
  const panel = await $('[data-testid="reader-settings"]');
  if (!(await panel.isExisting())) {
    await $(SETTINGS_TOGGLE).click();
    await panel.waitForDisplayed({ timeout: 5000 });
  }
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

async function resetPreferences() {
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
}

async function ensureMdMode(mode) {
  const button = await $('[data-testid="mode-toggle-button"]');
  if ((await button.getAttribute('data-mode')) !== mode) {
    await button.click();
    await browser.waitUntil(
      async () => (await markdownSnapshot()).mode === mode,
      { timeout: 5000, timeoutMsg: `Could not switch Markdown surface to ${mode} mode` },
    );
  }
}

describe('Stage 3 native Markdown support', () => {
  it('opens a Markdown file via the picker-supported path and renders highlighted code + unknown fallback in Shadow DOM', async () => {
    // The native picker filters to .epub/.md (unit-tested in file-picker.test.ts);
    // the debug bridge opens through the exact same openBookPath pipeline.
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();

    const snap = await markdownSnapshot();
    assert.equal(snap.bookName, 'sample-technical.md');
    assert.equal(snap.surfaceExists, true);
    assert.equal(snap.shadowExists, true);
    assert.equal(snap.lightDomMarkdownCount, 0, 'Markdown content lives inside the Shadow DOM only');
    assert.equal(snap.lightDomHeadingCount, 0, 'No Markdown headings leak into the light DOM');
    assert.equal(snap.activeTestId, 'reader-viewport', 'viewport is focused after opening');
    assert.match(snap.text, /Lume Technical Sample/);
    assert.match(snap.text, /LUME_MD_LONG_LINE_MARKER/);

    const details = await browser.execute(() => {
      const host = document.querySelector('[data-testid="markdown-surface"]');
      const root = host.shadowRoot;
      const article = root.querySelector('[data-testid="markdown-content"]');
      const style = root.querySelector('#lume-markdown-style');
      const pres = Array.from(article.querySelectorAll('pre'));
      const longPre = pres.find((pre) => pre.textContent.includes('LUME_MD_LONG_LINE_MARKER'));
      const unknownPre = pres.find((pre) =>
        (pre.querySelector('code')?.getAttribute('class') ?? '').includes('language-text'),
      );
      const rustPre = pres.find((pre) => pre.textContent.includes('println!'));
      const pythonPre = pres.find((pre) => pre.textContent.includes('def greet'));
      const tokenSpan = longPre?.querySelector('code span span, code span');
      const beforeScroll = longPre?.scrollLeft ?? -1;
      if (longPre) longPre.scrollLeft = 120;
      const scrolledTo = longPre?.scrollLeft ?? -1;
      if (longPre) longPre.scrollLeft = 0;

      const preStyle = (pre) => {
        if (!pre) return null;
        const style = getComputedStyle(pre);
        return {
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
          overflowWrap: style.overflowWrap,
          scrollWidth: pre.scrollWidth,
          clientWidth: pre.clientWidth,
        };
      };

      const tokenSpans = Array.from(longPre?.querySelectorAll('code span') ?? []);
      return {
        totalPres: pres.length,
        shikiPres: article.querySelectorAll('pre.shiki').length,
        plainPres: article.querySelectorAll('pre.lume-code-plain').length,
        pythonLang: pythonPre?.querySelector('code')?.getAttribute('class') ?? null,
        rustLang: rustPre?.querySelector('code')?.getAttribute('class') ?? null,
        rustHighlighted: !!rustPre?.classList.contains('shiki') && rustPre.querySelectorAll('code span span').length > 0,
        pythonHighlighted: !!pythonPre?.classList.contains('shiki') && pythonPre.querySelectorAll('code span span').length > 0,
        tokenColorCount: new Set(tokenSpans.map((span) => getComputedStyle(span).color)).size,
        dualVars: tokenSpans.some((span) => {
          const attr = span.getAttribute('style') ?? '';
          return attr.includes('--shiki-light') && attr.includes('--shiki-dark');
        }),
        tokenSpanExists: !!tokenSpan,
        unknown: {
          exists: !!unknownPre,
          languageClass: unknownPre?.querySelector('code')?.getAttribute('class') ?? null,
          text: unknownPre?.textContent ?? '',
          styledTokenSpans: unknownPre
            ? Array.from(unknownPre.querySelectorAll('code span span')).filter((span) =>
                (span.getAttribute('style') ?? '').includes('--shiki-light'),
              ).length
            : -1,
          style: preStyle(unknownPre),
        },
        longLine: {
          exists: !!longPre,
          beforeScroll,
          scrolledTo,
          style: preStyle(longPre),
        },
        styleText: style?.textContent ?? '',
        styleId: style?.id ?? null,
      };
    });

    assert.equal(details.totalPres, 4);
    assert.equal(details.shikiPres, 4, 'all fenced blocks use the styled pre.shiki container');
    assert.equal(details.plainPres, 0);
    assert.match(details.pythonLang ?? '', /language-python/);
    assert.match(details.rustLang ?? '', /language-rust/);
    assert.equal(details.pythonHighlighted, true);
    assert.equal(details.rustHighlighted, true);
    assert.ok(details.tokenSpanExists, 'highlighted tokens exist');
    assert.ok(details.tokenColorCount >= 2, `expected multiple token colors, got ${details.tokenColorCount}`);
    assert.equal(details.dualVars, true, 'Shiki output carries dual-theme CSS variables');

    // Unknown language falls back to plain monospace with identical pre styling.
    assert.equal(details.unknown.exists, true);
    assert.match(details.unknown.languageClass ?? '', /language-text/);
    assert.match(details.unknown.text, /mystery -> \(x\) => x \* 42/);
    assert.equal(details.unknown.styledTokenSpans, 0, 'unknown fallback has no per-token Shiki colors');
    assert.ok(details.unknown.style);
    assert.deepEqual(
      {
        paddingTop: details.unknown.style.paddingTop,
        paddingRight: details.unknown.style.paddingRight,
        paddingBottom: details.unknown.style.paddingBottom,
        paddingLeft: details.unknown.style.paddingLeft,
        backgroundColor: details.unknown.style.backgroundColor,
        borderRadius: details.unknown.style.borderRadius,
        fontFamily: details.unknown.style.fontFamily,
        fontSize: details.unknown.style.fontSize,
        lineHeight: details.unknown.style.lineHeight,
        overflowX: details.unknown.style.overflowX,
        whiteSpace: details.unknown.style.whiteSpace,
        overflowWrap: details.unknown.style.overflowWrap,
      },
      {
        paddingTop: details.longLine.style.paddingTop,
        paddingRight: details.longLine.style.paddingRight,
        paddingBottom: details.longLine.style.paddingBottom,
        paddingLeft: details.longLine.style.paddingLeft,
        backgroundColor: details.longLine.style.backgroundColor,
        borderRadius: details.longLine.style.borderRadius,
        fontFamily: details.longLine.style.fontFamily,
        fontSize: details.longLine.style.fontSize,
        lineHeight: details.longLine.style.lineHeight,
        overflowX: details.longLine.style.overflowX,
        whiteSpace: details.longLine.style.whiteSpace,
        overflowWrap: details.longLine.style.overflowWrap,
      },
      'unknown-language fallback must inherit the exact EPUB code-block styles',
    );

    // Long code lines scroll horizontally instead of wrapping.
    assert.equal(details.longLine.exists, true);
    assert.equal(details.longLine.style.overflowX, 'auto');
    assert.equal(details.longLine.style.whiteSpace, 'pre');
    assert.equal(details.longLine.style.overflowWrap, 'normal');
    assert.match(details.longLine.style.fontFamily, /JetBrains Mono/);
    assert.ok(
      details.longLine.style.scrollWidth > details.longLine.style.clientWidth,
      `long line should overflow horizontally: scrollWidth=${details.longLine.style.scrollWidth} clientWidth=${details.longLine.style.clientWidth}`,
    );
    assert.ok(details.longLine.scrolledTo > 0, 'long code block can scroll horizontally');

    // Shadow DOM boundary inspection: reader CSS present, Tailwind absent.
    assert.equal(details.styleId, 'lume-markdown-style');
    assert.ok(details.styleText.includes('@font-face'), 'shadow style includes local @font-face rules');
    assert.ok(details.styleText.includes('.lume-markdown'), 'shadow style includes reader content rules');
    assert.ok(details.styleText.includes('--shiki-light'), 'shadow style includes Shiki CSS variable rules');
    assert.ok(!details.styleText.includes('@tailwind'), 'Tailwind must not be imported in the shadow style');
    assert.ok(!/\.flex\s*\{/.test(details.styleText), 'Tailwind utilities must not be present in the shadow style');
  });

  it('lists H1–H3 headings in the TOC and scrolls to clicked headings', async () => {
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    await ensureMdMode('scroll');

    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });

    const toc = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid="toc-item"]')).map((element) => ({
        label: (element.textContent ?? '').trim(),
        href: element.getAttribute('data-toc-href'),
        depth: element.getAttribute('data-depth'),
      })),
    );
    assert.deepEqual(toc, [
      { label: 'Lume Technical Sample', href: '#lume-technical-sample', depth: '0' },
      { label: 'Python Example', href: '#python-example', depth: '1' },
      { label: 'Rust Example', href: '#rust-example', depth: '1' },
      { label: 'Unknown Language', href: '#unknown-language', depth: '2' },
      { label: 'Local Image', href: '#local-image', depth: '1' },
      { label: 'More Details', href: '#more-details', depth: '2' },
    ]);

    // Click a nested H2/H3 target; the drawer closes and the heading scrolls near the top.
    await $('[data-toc-href="#rust-example"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'TOC drawer did not close after selecting a Markdown heading',
    });
    await browser.waitUntil(
      async () => (await markdownSnapshot()).scrollTop > 100,
      { timeout: 5000, timeoutMsg: 'TOC click did not scroll the Markdown surface' },
    );

    const grouped = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const scrollerRect = scroller.getBoundingClientRect();
      const heading = root.querySelector('#rust-example');
      return {
        scrollerTop: scroller.scrollTop,
        offset: heading.getBoundingClientRect().top - scrollerRect.top,
        focus: document.activeElement?.getAttribute?.('data-testid') ?? null,
      };
    });
    assert.ok(grouped.scrollerTop > 100);
    assert.ok(
      grouped.offset >= -8 && grouped.offset <= 80,
      `Rust heading should land near the top of the viewport, got offset ${grouped.offset}`,
    );
    assert.equal(grouped.focus, 'reader-viewport', 'viewport is refocused after TOC navigation');

    // Jump to the last heading (H3) and verify it is visible and further down.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-toc-href="#more-details"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
    });
    const last = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const scrollerRect = scroller.getBoundingClientRect();
      const heading = root.querySelector('#more-details');
      const rect = heading.getBoundingClientRect();
      return {
        scrollerTop: scroller.scrollTop,
        inView: rect.top >= scrollerRect.top - 2 && rect.bottom <= scrollerRect.bottom + 2,
        offset: rect.top - scrollerRect.top,
      };
    });
    assert.ok(last.scrollerTop > grouped.scrollerTop, 'last heading is further down the document');
    assert.equal(last.inView, true, `More Details heading should be in view, offset ${last.offset}`);

    // Filter still works for Markdown headings.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    const filter = await $('[data-testid="toc-filter-input"]');
    await filter.setValue('image');
    await browser.waitUntil(
      async () => {
        const labels = await browser.execute(() =>
          Array.from(document.querySelectorAll('[data-testid="toc-item"]')).map((element) =>
            (element.textContent ?? '').trim(),
          ),
        );
        return labels.includes('Local Image') && !labels.includes('Python Example');
      },
      { timeout: 5000, timeoutMsg: 'TOC filter did not narrow Markdown headings' },
    );
    const filtered = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid="toc-item"]')).map((element) =>
        (element.textContent ?? '').trim(),
      ),
    );
    assert.deepEqual(filtered, ['Lume Technical Sample', 'Local Image', 'More Details']);
    await $('[data-testid="toc-close-button"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
    });
  });

  it('applies theme, font family, size, line height and max width live without re-running Shiki', async () => {
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    await ensureMdMode('scroll');
    await ensureSettingsOpen();

    const initial = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const article = root.querySelector('[data-testid="markdown-content"]');
      const pre = Array.from(article.querySelectorAll('pre.shiki')).find((element) =>
        element.textContent.includes('LUME_MD_LONG_LINE_MARKER'),
      );
      const span = pre?.querySelector('code span');
      window.__lumeMarkdownPre = pre;
      window.__lumeMarkdownSpan = span;
      const articleStyle = getComputedStyle(article);
      const headingStyle = getComputedStyle(article.querySelector('h1'));
      return {
        docTheme: document.documentElement.dataset.theme,
        articleTheme: article.dataset.theme,
        scrollerBg: getComputedStyle(scroller).backgroundColor,
        articleColor: articleStyle.color,
        articleFontFamily: articleStyle.fontFamily,
        articleFontSize: articleStyle.fontSize,
        articleLineHeight: articleStyle.lineHeight,
        articleMaxWidth: articleStyle.maxWidth,
        headingColor: headingStyle.color,
        spanColor: span ? getComputedStyle(span).color : null,
        shikiCount: article.querySelectorAll('pre.shiki').length,
      };
    });

    assert.equal(initial.docTheme, 'light');
    assert.equal(initial.articleTheme, 'light');
    assert.equal(initial.scrollerBg, READER_BG.light);
    assert.equal(initial.articleColor, 'rgb(30, 41, 59)');
    assert.match(initial.articleFontFamily, /Source Serif 4/);
    assert.equal(initial.articleFontSize, '18px');
    assert.equal(initial.articleLineHeight, '28.8px');
    assert.equal(initial.articleMaxWidth, '720px');
    assert.equal(initial.headingColor, 'rgb(15, 23, 42)');
    assert.ok(initial.spanColor, 'highlighted token exists');

    // Theme switch is a CSS variable change; DOM nodes stay identical.
    await $('[data-testid="theme-dark"]').click();
    await browser.waitUntil(
      async () => (await storedPreference('theme')) === 'dark',
      { timeout: 5000, timeoutMsg: 'Theme preference was not persisted' },
    );
    const dark = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const article = root.querySelector('[data-testid="markdown-content"]');
      const currentSpan = article.querySelector('pre.shiki code span');
      const currentPre = window.__lumeMarkdownPre;
      const articleStyle = getComputedStyle(article);
      const headingStyle = getComputedStyle(article.querySelector('h1'));
      return {
        docTheme: document.documentElement.dataset.theme,
        articleTheme: article.dataset.theme,
        scrollerBg: getComputedStyle(scroller).backgroundColor,
        articleColor: articleStyle.color,
        headingColor: headingStyle.color,
        spanColor: window.__lumeMarkdownSpan ? getComputedStyle(window.__lumeMarkdownSpan).color : null,
        sameSpan: !!window.__lumeMarkdownSpan && article.contains(window.__lumeMarkdownSpan),
        samePre: !!currentPre && article.contains(currentPre),
        spanConnected: !!window.__lumeMarkdownSpan && window.__lumeMarkdownSpan.isConnected,
        shikiCount: article.querySelectorAll('pre.shiki').length,
      };
    });
    assert.equal(dark.docTheme, 'dark');
    assert.equal(dark.articleTheme, 'dark');
    assert.equal(dark.scrollerBg, READER_BG.dark);
    assert.equal(dark.articleColor, 'rgb(219, 226, 234)');
    assert.equal(dark.headingColor, 'rgb(241, 245, 249)');
    assert.notEqual(dark.spanColor, initial.spanColor, 'Shiki token color switches through CSS variables');
    assert.equal(dark.sameSpan, true, 'Shiki did not re-run: token span is the same DOM node');
    assert.equal(dark.samePre, true, 'Shiki did not re-run: pre node is the same DOM node');
    assert.equal(dark.spanConnected, true);
    assert.equal(dark.shikiCount, initial.shikiCount);

    // Typography controls apply to the Markdown article live.
    await $('[data-testid="font-sans"]').click();
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const article = document
            .querySelector('[data-testid="markdown-surface"]')
            .shadowRoot.querySelector('[data-testid="markdown-content"]');
          return getComputedStyle(article).fontFamily.includes('Inter');
        }),
      { timeout: 5000, timeoutMsg: 'Markdown text did not switch to Inter' },
    );
    await setRange('font-size-slider', 24);
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const article = document
            .querySelector('[data-testid="markdown-surface"]')
            .shadowRoot.querySelector('[data-testid="markdown-content"]');
          return getComputedStyle(article).fontSize === '24px';
        }),
      { timeout: 5000, timeoutMsg: 'Markdown font size did not change to 24px' },
    );
    await setRange('line-height-slider', 2);
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const article = document
            .querySelector('[data-testid="markdown-surface"]')
            .shadowRoot.querySelector('[data-testid="markdown-content"]');
          return getComputedStyle(article).lineHeight === '48px';
        }),
      { timeout: 5000, timeoutMsg: 'Markdown line height did not change to 2.0' },
    );
    await setRange('max-width-slider', 560);
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const article = document
            .querySelector('[data-testid="markdown-surface"]')
            .shadowRoot.querySelector('[data-testid="markdown-content"]');
          return getComputedStyle(article).maxWidth === '560px';
        }),
      { timeout: 5000, timeoutMsg: 'Markdown max width did not change to 560px' },
    );

    const typography = await browser.execute(() => {
      const article = document
        .querySelector('[data-testid="markdown-surface"]')
        .shadowRoot.querySelector('[data-testid="markdown-content"]');
      const style = getComputedStyle(article);
      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        maxWidth: style.maxWidth,
        width: article.getBoundingClientRect().width,
        sameSpan: !!window.__lumeMarkdownSpan && window.__lumeMarkdownSpan.isConnected,
      };
    });
    assert.match(typography.fontFamily, /Inter/);
    assert.equal(typography.fontSize, '24px');
    assert.equal(typography.lineHeight, '48px');
    assert.equal(typography.maxWidth, '560px');
    assert.ok(typography.width <= 560.5, `article width ${typography.width} should honor max-width`);
    assert.equal(typography.sameSpan, true, 'typography changes also never re-run Shiki');

    // Reset for later specs.
    await resetPreferences();
    await browser.execute(() => {
      document.documentElement.dataset.theme = 'light';
    });
  });

  it('renders local relative images through the Tauri asset protocol', async () => {
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();

    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
          const img = root?.querySelector('.lume-markdown img');
          return !!img && img.complete && img.naturalWidth > 0;
        }),
      { timeout: 20000, interval: 100, timeoutMsg: 'Local Markdown image never finished loading' },
    );

    const image = await browser.execute(() => {
      const article = document
        .querySelector('[data-testid="markdown-surface"]')
        .shadowRoot.querySelector('[data-testid="markdown-content"]');
      const img = article.querySelector('img');
      const rect = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      return {
        src: img.getAttribute('src'),
        resolvedSrc: img.currentSrc || img.src,
        alt: img.getAttribute('alt'),
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: rect.width,
        height: rect.height,
        maxWidth: style.maxWidth,
      };
    });

    assert.equal(image.alt, 'Lume sample diagram');
    assert.match(
      image.src ?? '',
      /^(asset:|https?:\/\/asset\.localhost|asset:\/\/localhost)/,
      `image src should use the Tauri asset protocol, got ${image.src}`,
    );
    assert.equal(image.complete, true);
    assert.ok(image.naturalWidth > 0, `image naturalWidth should be > 0, got ${image.naturalWidth}`);
    assert.ok(image.naturalHeight > 0);
    assert.ok(image.width > 0 && image.height > 0, 'image is laid out visibly');
    assert.equal(image.maxWidth, '100%');
  });

  it('supports paginated/scrolled modes, page turning and TOC jumps in Markdown', async () => {
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();

    // Scrolled mode: Next/Prev and arrow keys move vertical scroll.
    await ensureMdMode('scroll');
    let snap = await markdownSnapshot();
    assert.equal(snap.mode, 'scroll');
    assert.equal(snap.scrollTop, 0);
    await $('[data-testid="next-page-button"]').click();
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollTop > 0, {
      timeout: 5000,
      timeoutMsg: 'Next button did not scroll the Markdown surface',
    });
    const scrolledDown = (await markdownSnapshot()).scrollTop;
    assert.equal((await markdownSnapshot()).activeTestId, 'reader-viewport');
    await $('[data-testid="prev-page-button"]').click();
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollTop < scrolledDown, {
      timeout: 5000,
      timeoutMsg: 'Prev button did not scroll the Markdown surface back',
    });
    assert.equal((await markdownSnapshot()).activeTestId, 'reader-viewport');

    await browser.keys('ArrowRight');
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollTop > 0, {
      timeout: 5000,
      timeoutMsg: 'ArrowRight did not scroll the Markdown surface',
    });
    const afterArrow = (await markdownSnapshot()).scrollTop;
    await browser.keys('ArrowLeft');
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollTop < afterArrow, {
      timeout: 5000,
      timeoutMsg: 'ArrowLeft did not scroll the Markdown surface back',
    });

    // Paginated mode: columns page horizontally; Next/Prev and arrows turn pages.
    await ensureMdMode('paginated');
    const layout = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const article = root.querySelector('[data-testid="markdown-content"]');
      return {
        mode: scroller.dataset.mode,
        columnWidth: article.style.columnWidth,
        height: article.style.height,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        scrollLeft: scroller.scrollLeft,
      };
    });
    assert.equal(layout.mode, 'paginated');
    assert.ok(layout.columnWidth.endsWith('px'), `expected px column width, got ${layout.columnWidth}`);
    assert.ok(layout.height.endsWith('px'), `expected fixed column height, got ${layout.height}`);
    assert.ok(
      layout.scrollWidth > layout.clientWidth,
      `Markdown should span multiple pages: scrollWidth=${layout.scrollWidth} clientWidth=${layout.clientWidth}`,
    );

    // Reset to the first page via TOC jump to the first heading.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-toc-href="#lume-technical-sample"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
    });
    assert.equal((await markdownSnapshot()).scrollLeft, 0);

    await $('[data-testid="next-page-button"]').click();
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollLeft > 0, {
      timeout: 5000,
      timeoutMsg: 'Next button did not turn the Markdown page',
    });
    const pageTwo = (await markdownSnapshot()).scrollLeft;
    assert.equal((await markdownSnapshot()).activeTestId, 'reader-viewport');

    await $('[data-testid="prev-page-button"]').click();
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollLeft < pageTwo, {
      timeout: 5000,
      timeoutMsg: 'Prev button did not turn back a Markdown page',
    });
    assert.equal((await markdownSnapshot()).scrollLeft, 0);
    assert.equal((await markdownSnapshot()).activeTestId, 'reader-viewport');

    await browser.keys('ArrowRight');
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollLeft > 0, {
      timeout: 5000,
      timeoutMsg: 'ArrowRight did not turn the Markdown page',
    });
    const arrowPage = (await markdownSnapshot()).scrollLeft;
    await browser.keys('ArrowLeft');
    await browser.waitUntil(async () => (await markdownSnapshot()).scrollLeft < arrowPage, {
      timeout: 5000,
      timeoutMsg: 'ArrowLeft did not turn the Markdown page back',
    });

    // TOC jump into the middle of the document lands in paginated mode too.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-toc-href="#local-image"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
    });
    const jumped = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const heading = root.querySelector('#local-image');
      const scrollerRect = scroller.getBoundingClientRect();
      const rect = heading.getBoundingClientRect();
      return {
        scrollLeft: scroller.scrollLeft,
        inView: rect.left >= scrollerRect.left - 2 && rect.right <= scrollerRect.right + 2,
      };
    });
    assert.ok(jumped.scrollLeft > 0, 'TOC jump should advance to a later page');
    assert.equal(jumped.inView, true, 'Local Image heading should be visible after TOC jump');

    // Leave later specs in the default paginated mode.
    await ensureMdMode('paginated');
  });
});
