import assert from 'node:assert/strict';
import {
  goToLibrary,
  invokeFromPage,
  markdownSnapshot,
  openFixture,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function findBook(fileName) {
  const books = await invokeFromPage('list_books', {});
  return books.find((book) => book.filePath.endsWith(fileName)) ?? null;
}

async function getProgress(bookId) {
  return invokeFromPage('get_progress', { bookId });
}

async function waitForProgress(bookId, predicate, timeout = 10000) {
  let last = null;
  await browser.waitUntil(
    async () => {
      last = await getProgress(bookId);
      return !!last && predicate(last);
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `Timed out waiting for progress; last: ${JSON.stringify(last)}`,
    },
  );
  return last;
}

async function openCard(format) {
  await browser.execute((wanted) => {
    const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find(
      (element) => element.getAttribute('data-format') === wanted,
    );
    if (!card) throw new Error(`No library card with format ${wanted}`);
    card.click();
  }, format);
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

async function scrollMarkdownTo(fraction) {
  await browser.execute((value) => {
    const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
    const scroller = root.querySelector('[data-testid="markdown-scroller"]');
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = Math.round(maxTop * value);
    scroller.dispatchEvent(new Event('scroll'));
  }, fraction);
}

async function scrollMarkdownToHeading(href) {
  await $('[data-testid="toc-toggle-button"]').click();
  await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
  await $(`[data-toc-href="${href}"]`).click();
  await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
    timeout: 5000,
  });
}

describe('Reading progress persistence and restore', () => {
  it('saves the EPUB CFI on relocate and reopens the book at that position', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const book = await findBook('sample-code.epub');
    assert.ok(book, 'EPUB is in the library');

    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-toc-href="OEBPS/text/ch2.xhtml"]').click();
    await waitForText('LUME_CH2_MARKER');

    const saved = await waitForProgress(book.id, (progress) => typeof progress.cfi === 'string' && progress.cfi.length > 0);
    assert.match(saved.cfi, /^epubcfi\(/, 'saved CFI is an epubcfi');
    assert.ok(saved.scrollPercent >= 0 && saved.scrollPercent <= 1);
    assert.equal(saved.anchor, null);
    assert.equal(saved.quote, null);

    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCard('epub');
    await waitForReady();
    await waitForText('LUME_CH2_MARKER');
    const snap = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      const contents = view?.renderer?.getContents?.() ?? [];
      return {
        index: contents[0]?.index ?? null,
        text: contents[0]?.doc?.body?.innerText ?? '',
      };
    });
    assert.equal(snap.text.includes('LUME_CH1_MARKER'), false, 'reopened EPUB is not on chapter 1');
    assert.equal(snap.text.includes('LUME_CH2_MARKER'), true, 'reopened EPUB lands on chapter 2');
  });

  it('saves Markdown anchor + offset + text quote, restores them, and falls back to quote then percent', async () => {
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    await ensureMdMode('scroll');
    const book = await findBook('sample-technical.md');
    assert.ok(book, 'Markdown book is in the library');

    // Go to the Python heading, then deeper into that section so the saved
    // offset is not zero and the quote has full context on both sides.
    await scrollMarkdownToHeading('#python-example');
    await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      scroller.scrollTop += 80;
      scroller.dispatchEvent(new Event('scroll'));
    });
    const saved = await waitForProgress(
      book.id,
      (progress) => progress.anchor === 'python-example' && typeof progress.offset === 'number',
    );
    assert.ok(saved.offset > 32, `offset inside the Python section should be > 32, got ${saved.offset}`);
    assert.ok(saved.scrollPercent > 0);
    const quote = JSON.parse(saved.quote);
    assert.equal(typeof quote.exact, 'string');
    assert.ok(quote.exact.length > 0, 'quote has a snippet');
    assert.ok(quote.prefix.length <= 32 && quote.suffix.length <= 32, 'quote context is at most 32 chars');
    assert.ok(
      quote.prefix.length === 32 || quote.suffix.length === 32,
      `quote has ~32 chars of context on at least one side: ${JSON.stringify(quote)}`,
    );
    const quoteInText = await browser.execute((snippet) => {
      const article = document
        .querySelector('[data-testid="markdown-surface"]')
        .shadowRoot.querySelector('[data-testid="markdown-content"]');
      return (article.textContent ?? '').includes(snippet);
    }, quote.exact.trim());
    assert.equal(quoteInText, true, 'quote snippet exists in the rendered text');

    const savedScrollTop = (await markdownSnapshot()).scrollTop;
    assert.ok(savedScrollTop > 100);

    // Reopen from the library: anchor + offset restore the position.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCard('md');
    await waitForMarkdownReady();
    assert.equal((await markdownSnapshot()).mode, 'scroll', 'reading mode preference still applies');
    const restoredTop = (await markdownSnapshot()).scrollTop;
    assert.ok(
      Math.abs(restoredTop - savedScrollTop) <= 200,
      `anchor/offset restore should land near ${savedScrollTop}, got ${restoredTop}`,
    );
    const restoredSection = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const heading = root.querySelector('#python-example');
      const scrollerRect = scroller.getBoundingClientRect();
      return {
        headingTop: heading.getBoundingClientRect().top - scrollerRect.top,
        scrollTop: scroller.scrollTop,
      };
    });
    assert.ok(restoredSection.scrollTop > 100, 'reopened Markdown is scrolled to the saved section');
    assert.ok(restoredSection.headingTop < 0, 'reopened Markdown is scrolled at or past the saved heading');

    // Text-quote fallback: remove the anchor, keep the quote; the position
    // should still resolve through the quote.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await invokeFromPage('save_progress', {
      progress: {
        bookId: book.id,
        cfi: null,
        anchor: 'missing-anchor-xyz',
        offset: saved.offset,
        quote: saved.quote,
        scrollPercent: 0,
        updatedAt: new Date().toISOString(),
      },
    });
    await openCard('md');
    await waitForMarkdownReady();
    const quoteTop = (await markdownSnapshot()).scrollTop;
    assert.ok(
      Math.abs(quoteTop - savedScrollTop) <= 200,
      `text-quote fallback should land near ${savedScrollTop}, got ${quoteTop}`,
    );

    // Scroll-percent fallback: no anchor, no quote.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await invokeFromPage('save_progress', {
      progress: {
        bookId: book.id,
        cfi: null,
        anchor: 'missing-anchor-xyz',
        offset: 0,
        quote: null,
        scrollPercent: 0.5,
        updatedAt: new Date().toISOString(),
      },
    });
    await openCard('md');
    await waitForMarkdownReady();
    const percentCheck = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      const scroller = root.querySelector('[data-testid="markdown-scroller"]');
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      return { scrollTop: scroller.scrollTop, maxTop };
    });
    assert.ok(percentCheck.maxTop > 0);
    assert.ok(
      Math.abs(percentCheck.scrollTop / percentCheck.maxTop - 0.5) <= 0.05,
      `scroll-percent fallback should land near 50%, got ${percentCheck.scrollTop}/${percentCheck.maxTop}`,
    );
  });
});
