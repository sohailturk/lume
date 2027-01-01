import assert from 'node:assert/strict';
import {
  findBook,
  goToLibrary,
  markdownSnapshot,
  openCardByFormat,
  openFixture,
  selectSurfaceText,
  storedPreference,
  waitForAnnotationCount,
  waitForMarkdownReady,
  waitForProgress,
} from '../helpers.js';

async function ensureSettingsOpen() {
  const panel = await $('[data-testid="reader-settings"]');
  if (!(await panel.isExisting())) {
    await $('[data-testid="settings-toggle-button"]').click();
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
    { timeout: 5000, timeoutMsg: 'Could not reset preferences' },
  );
  await $('[data-testid="settings-close-button"]').click();
  await browser.waitUntil(async () => !(await $('[data-testid="reader-settings"]').isExisting()), {
    timeout: 5000,
  });
}

async function plainSurfaceSnapshot() {
  return browser.execute(() => {
    const host = document.querySelector('[data-testid="markdown-surface"]');
    const root = host?.shadowRoot ?? null;
    const scroller = root?.querySelector('[data-testid="markdown-scroller"]') ?? null;
    const article = root?.querySelector('[data-testid="markdown-content"]') ?? null;
    const style = article ? getComputedStyle(article) : null;
    return {
      renderMode: article?.dataset.renderMode ?? null,
      className: article?.className ?? null,
      lineCount: article?.querySelectorAll('.lume-plain-line').length ?? 0,
      unsafeOrMarkupCount: article?.querySelectorAll('script,img,h1,h2,strong,a').length ?? -1,
      text: article?.textContent ?? '',
      articleTheme: article?.dataset.theme ?? null,
      scrollerBg: scroller ? getComputedStyle(scroller).backgroundColor : null,
      fontFamily: style?.fontFamily ?? null,
      fontSize: style?.fontSize ?? null,
      lineHeight: style?.lineHeight ?? null,
      maxWidth: style?.maxWidth ?? null,
      marks: article
        ? Array.from(article.querySelectorAll('mark.lume-annotation-mark')).map((mark) => ({
            id: mark.getAttribute('data-annotation-id'),
            text: mark.textContent ?? '',
          }))
        : [],
      lightDomMarkdown: document.querySelectorAll('.lume-markdown').length,
    };
  });
}

describe('Stage 7 TXT safe plain-text reading', () => {
  it('renders literal plain text with themes, typography, search, highlights and progress', async () => {
    await openFixture('sample.txt');
    await waitForMarkdownReady();
    const snap = await markdownSnapshot();
    assert.equal(snap.bookName, 'sample.txt');
    assert.equal(snap.toastVisible, false);

    const plain = await plainSurfaceSnapshot();
    assert.equal(plain.renderMode, 'plain');
    assert.match(plain.className, /lume-plain-text/);
    assert.ok(plain.lineCount > 40, `expected many plain text lines, got ${plain.lineCount}`);
    assert.equal(plain.unsafeOrMarkupCount, 0, 'TXT must not render HTML or Markdown elements');
    assert.match(plain.text, /LUME_TXT_MARKER/);
    assert.match(plain.text, /Literal markup: <script>window\.top\.__LUME_SCRIPT_RAN__ = true<\/script>/);
    assert.match(plain.text, /# Not a heading/);
    assert.match(plain.text, /\*\*not bold\*\* and \[not a link\]\(https:\/\/example\.invalid\)/);
    assert.match(plain.text, /LUME_TXT_END_MARKER/);
    assert.equal(plain.lightDomMarkdown, 0, 'TXT content stays inside the Shadow DOM');
    // TXT has no headings, so no TOC button.
    assert.equal(await $('[data-testid="toc-toggle-button"]').isExisting(), false);

    // Use scrolled mode so max-width applies directly to the article.
    const modeButton = await $('[data-testid="mode-toggle-button"]');
    if ((await modeButton.getAttribute('data-mode')) !== 'scroll') {
      await modeButton.click();
      await browser.waitUntil(async () => (await markdownSnapshot()).mode === 'scroll', {
        timeout: 5000,
      });
    }

    // Reader themes and typography apply to the plain-text surface.
    await ensureSettingsOpen();
    await $('[data-testid="theme-dark"]').click();
    await browser.waitUntil(async () => (await storedPreference('theme')) === 'dark', {
      timeout: 5000,
      timeoutMsg: 'Theme preference was not persisted for TXT',
    });
    await $('[data-testid="font-sans"]').click();
    await setRange('font-size-slider', 24);
    await setRange('line-height-slider', 2);
    await setRange('max-width-slider', 560);
    await browser.waitUntil(
      async () => {
        const current = await plainSurfaceSnapshot();
        return (
          current.articleTheme === 'dark' &&
          current.scrollerBg === 'rgb(15, 23, 42)' &&
          /Inter/.test(current.fontFamily ?? '') &&
          current.fontSize === '24px' &&
          current.lineHeight === '48px' &&
          current.maxWidth === '560px'
        );
      },
      { timeout: 8000, interval: 120, timeoutMsg: 'TXT theme/typography controls did not apply' },
    );
    await resetPreferences();
    await browser.waitUntil(async () => {
      const current = await plainSurfaceSnapshot();
      return current.articleTheme === 'light' && current.fontSize === '18px';
    }, { timeout: 5000, interval: 120, timeoutMsg: 'TXT preferences did not reset' });

    // Highlights on TXT use the same text-quote anchors as Markdown.
    // Create the highlight while the selected line is visible at the top.
    const book = await findBook('sample.txt');
    assert.ok(book, 'sample.txt is in the library');
    await selectSurfaceText('Selectable TXT sentence for highlights.');
    const toolbar = await $('[data-testid="highlight-toolbar"]');
    await toolbar.waitForDisplayed({ timeout: 5000 });
    await $('[data-testid="highlight-note-input"]').setValue('TXT highlight note');
    await $('[data-testid="highlight-color-yellow"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="highlight-toolbar"]').isExisting()), {
      timeout: 5000,
    });
    const annotations = await waitForAnnotationCount(book.id, 1);
    assert.equal(annotations[0].selectedText, 'Selectable TXT sentence for highlights.');
    assert.equal(annotations[0].note, 'TXT highlight note');
    const quote = JSON.parse(annotations[0].anchor);
    assert.equal(quote.exact, 'Selectable TXT sentence for highlights.');
    await browser.waitUntil(async () => (await plainSurfaceSnapshot()).marks.length === 1, {
      timeout: 8000,
      timeoutMsg: 'TXT highlight mark was not rendered',
    });

    // In-book search works on the plain text and jumps to the match.
    await $('[data-testid="search-toggle-button"]').click();
    const searchInput = await $('[data-testid="inbook-search-input"]');
    await searchInput.waitForDisplayed({ timeout: 5000 });
    await searchInput.click();
    await searchInput.setValue('LUME_TXT_END_MARKER');
    await browser.waitUntil(
      async () => (await $$('[data-testid="inbook-search-result"]')).length === 1,
      { timeout: 8000, interval: 120, timeoutMsg: 'TXT search did not find the end marker' },
    );
    const result = await $('[data-testid="inbook-search-result"]');
    assert.match(await result.getText(), /LUME_TXT_END_MARKER/);
    await result.click();
    await browser.waitUntil(
      async () => {
        const current = await markdownSnapshot();
        return current.scrollLeft > 0 || current.scrollTop > 0;
      },
      { timeout: 8000, interval: 120, timeoutMsg: 'TXT search result did not scroll to the match' },
    );
    await $('[data-testid="search-close-button"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="search-panel"]').isExisting()), {
      timeout: 5000,
    });

    // Scrolled mode + progress restore using the text quote.
    await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      scroller.scrollTop = Math.round(maxTop * 0.75);
      scroller.dispatchEvent(new Event('scroll'));
    });
    const saved = await waitForProgress(
      book.id,
      (progress) => typeof progress.quote === 'string' && progress.scrollPercent > 0.5,
    );
    assert.equal(saved.anchor, null, 'TXT has no heading anchors');
    assert.ok(typeof saved.offset === 'number');
    const savedTop = (await markdownSnapshot()).scrollTop;
    assert.ok(savedTop > 100, `expected scrolled TXT position, got ${savedTop}`);

    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCardByFormat('txt');
    await waitForMarkdownReady();
    assert.equal((await markdownSnapshot()).mode, 'scroll', 'TXT reading mode persists');
    const restored = await markdownSnapshot();
    assert.ok(
      restored.scrollTop > 100 && Math.abs(restored.scrollTop - savedTop) <= 250,
      `TXT progress should restore near ${savedTop}, got ${restored.scrollTop}`,
    );
    const restoredPlain = await plainSurfaceSnapshot();
    assert.equal(restoredPlain.renderMode, 'plain');
    assert.match(restoredPlain.text, /Literal markup: <script>/);
    assert.equal(restoredPlain.unsafeOrMarkupCount, 0);
    await browser.waitUntil(async () => (await plainSurfaceSnapshot()).marks.length === 1, {
      timeout: 8000,
      timeoutMsg: 'TXT highlight mark was not restored after reopening',
    });
    await waitForAnnotationCount(book.id, 1);
  });
});
