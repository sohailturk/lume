import assert from 'node:assert/strict';
import {
  ensurePaginatedMode,
  openFixture,
  resetProgress,
  readerSnapshot,
  waitForReady,
  waitForText,
} from '../helpers.js';

const position = () => browser.execute(() => {
  const renderer = document.querySelector('foliate-view')?.renderer;
  const contents = renderer?.getContents?.() ?? [];
  return {
    index: contents[0]?.index ?? null,
    page: renderer?.page ?? null,
    pages: renderer?.pages ?? null,
  };
});

async function waitForPosition(index, page, timeout = 10000) {
  let last = null;
  await browser.waitUntil(
    async () => {
      last = await position();
      return last.index === index && last.page === page;
    },
    {
      timeout,
      interval: 100,
      timeoutMsg: `Timed out waiting for chapter index ${index} page ${page}`,
    },
  );
  return last;
}

describe('Page navigation', () => {
  it('supports Next/Prev buttons and Left/Right arrow keys on the focused viewport', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await ensurePaginatedMode();

    let snap = await readerSnapshot();
    assert.equal(snap.index, 0);
    assert.equal(snap.rendererPage, 1);
    assert.equal(snap.activeTestId, 'reader-viewport', 'viewport is focused after opening');

    // Next button moves from the single-page chapter 1 to chapter 2; Prev returns.
    await $('[data-testid="next-page-button"]').click();
    await waitForPosition(1, 1);
    await waitForText('LUME_CH2_MARKER');
    assert.equal((await readerSnapshot()).activeTestId, 'reader-viewport', 'button refocuses viewport');
    await $('[data-testid="prev-page-button"]').click();
    await waitForPosition(0, 1);
    await waitForText('LUME_CH1_MARKER');
    assert.equal((await readerSnapshot()).activeTestId, 'reader-viewport', 'button refocuses viewport');

    // ArrowRight goes ch1 -> ch2 (page 1), then turns pages inside chapter 2.
    await browser.keys('ArrowRight');
    await waitForPosition(1, 1);
    assert.match((await readerSnapshot()).text, /LUME_CH2_MARKER/);
    const chapterTwo = await position();
    assert.ok(chapterTwo.pages >= 4, `chapter 2 should have multiple pages, got ${chapterTwo.pages}`);

    await browser.keys('ArrowRight');
    await waitForPosition(1, 2);
    await browser.keys('ArrowRight');
    await waitForPosition(1, 3);

    // ArrowLeft turns back a page, then rewinds to the previous chapter.
    await browser.keys('ArrowLeft');
    await waitForPosition(1, 2);
    await browser.keys('ArrowLeft');
    await waitForPosition(1, 1);
    await browser.keys('ArrowLeft');
    await waitForPosition(0, 1);
    assert.match((await readerSnapshot()).text, /LUME_CH1_MARKER/);
  });

  it('ignores arrow keys while an input has focus and does nothing when the viewport is not focused', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await ensurePaginatedMode();

    // Open the TOC drawer and focus its filter input.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    const filter = await $('[data-testid="toc-filter-input"]');
    await filter.click();
    await browser.waitUntil(
      async () => (await readerSnapshot()).activeTestId === 'toc-filter-input',
      { timeout: 5000, timeoutMsg: 'TOC filter input did not receive focus' },
    );

    await browser.keys('ArrowRight');
    await browser.keys('ArrowRight');
    await browser.keys('ArrowLeft');
    await browser.pause(400);
    let snap = await readerSnapshot();
    assert.equal(snap.index, 0, 'arrow keys in a focused input must not turn pages');
    assert.equal(snap.rendererPage, 1);
    assert.match(snap.text, /LUME_CH1_MARKER/);
    assert.equal(await filter.getValue(), '', 'arrow keys in the input should not type into the reader');

    // Close the drawer, then focus a toolbar button (not the viewport).
    await $('[data-testid="toc-close-button"]').click();
    await browser.execute(() => {
      document.querySelector('[data-testid="open-book-button"]').focus();
    });
    await browser.keys('ArrowRight');
    await browser.pause(400);
    snap = await readerSnapshot();
    assert.equal(snap.index, 0, 'arrow keys must not turn pages when the viewport is not focused');
    assert.equal(snap.rendererPage, 1);
    assert.equal(snap.activeTestId, 'open-book-button');

    // Focusing the viewport again makes arrows work.
    await browser.execute(() => {
      document.querySelector('[data-testid="reader-viewport"]').focus();
    });
    await browser.keys('ArrowRight');
    await waitForPosition(1, 1);
    await waitForText('LUME_CH2_MARKER');
  });
});
