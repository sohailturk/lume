import assert from 'node:assert/strict';
import { fixturePath, openFixture, readerSnapshot, waitForMarkdownReady, waitForReady, waitForText } from '../helpers.js';

async function activeTestId() {
  return browser.execute(() => document.activeElement?.getAttribute('data-testid') ?? null);
}

async function waitForActiveTestId(expected, timeout = 5000) {
  await browser.waitUntil(
    async () => (await activeTestId()) === expected,
    { timeout, interval: 100, timeoutMsg: `Timed out waiting for ${expected} to receive focus` },
  );
}

async function setNextOpenPath(path) {
  await browser.execute((p) => {
    if (!window.__LUME_E2E__) throw new Error('E2E bridge missing');
    window.__LUME_E2E__.setNextOpenPath(p);
  }, path);
}

describe('Stage 6 keyboard shortcuts', () => {
  it('Ctrl+F opens in-book search, Esc closes it, Ctrl+L opens the library, and Ctrl+O opens a book', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    // Ctrl+F from the focused viewport opens the search panel and focuses its input.
    await browser.keys(['Control', 'f']);
    await $('[data-testid="search-panel"]').waitForDisplayed({ timeout: 5000 });
    await waitForActiveTestId('inbook-search-input');

    // While typing in the input, shortcuts other than normal text input must not fire.
    await setNextOpenPath(fixturePath('sample-technical.md'));
    await browser.keys(['Control', 'l']);
    await browser.keys(['Control', 'o']);
    await browser.keys('Escape');
    await browser.pause(300);
    assert.equal(await $('[data-testid="library-view"]').isExisting(), false, 'Ctrl+L must not fire in an input');
    assert.equal(await $('[data-testid="search-panel"]').isExisting(), true, 'Esc must not fire in an input');
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-code.epub', 'Ctrl+O must not fire in an input');

    // With the viewport focused again, Escape closes the search panel.
    await browser.execute(() => {
      document.querySelector('[data-testid="reader-viewport"]').focus();
    });
    await browser.keys('Escape');
    await browser.waitUntil(async () => !(await $('[data-testid="search-panel"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'Escape did not close the search panel',
    });

    // Ctrl+L switches to the library and focuses the library search field.
    await browser.keys(['Control', 'l']);
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 5000 });
    await waitForActiveTestId('library-search-input');

    // Typing in the library search input suppresses Ctrl+O too.
    await browser.keys(['Control', 'o']);
    await browser.pause(300);
    assert.equal(await $('[data-testid="library-view"]').isExisting(), true, 'Ctrl+O must not fire in the library search input');

    // Move focus to a non-editable element; Ctrl+O now uses the queued open path.
    await $('[data-testid="library-view"] h1').click();
    await browser.keys(['Control', 'o']);
    await waitForMarkdownReady();
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-technical.md');

    // Ctrl+F works in Markdown too; Escape closes the panel from the viewport.
    await browser.keys(['Control', 'f']);
    await $('[data-testid="search-panel"]').waitForDisplayed({ timeout: 5000 });
    await waitForActiveTestId('inbook-search-input');
    await browser.execute(() => {
      document.querySelector('[data-testid="reader-viewport"]').focus();
    });
    await browser.keys('Escape');
    await browser.waitUntil(async () => !(await $('[data-testid="search-panel"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'Escape did not close the Markdown search panel',
    });

    // Escape closes a drawer (TOC) as well.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await browser.execute(() => {
      document.querySelector('[data-testid="reader-viewport"]').focus();
    });
    await browser.keys('Escape');
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'Escape did not close the TOC drawer',
    });
  });

  it('does not fire Ctrl+O, Ctrl+F, Ctrl+L or Escape while typing in an input', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    const filter = await $('[data-testid="toc-filter-input"]');
    await filter.click();
    await waitForActiveTestId('toc-filter-input');

    await setNextOpenPath(fixturePath('sample-technical.md'));
    await browser.keys(['Control', 'o']);
    await browser.keys(['Control', 'f']);
    await browser.keys(['Control', 'l']);
    await browser.keys('Escape');
    await browser.pause(400);

    const snap = await readerSnapshot();
    assert.equal(snap.viewExists, true, 'still in the reader');
    assert.equal(await $('[data-testid="library-view"]').isExisting(), false, 'Ctrl+L did not fire');
    assert.equal(await $('[data-testid="search-panel"]').isExisting(), false, 'Ctrl+F did not fire');
    assert.equal(await $('[data-testid="toc-drawer"]').isExisting(), true, 'Escape did not close the drawer from an input');
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-code.epub', 'Ctrl+O did not open a book');
    assert.equal(await filter.getValue(), '', 'input value unchanged');

    // Clean up the queued path and verify the drawer closes with focus outside the input.
    await setNextOpenPath(null);
    await browser.execute(() => {
      document.querySelector('[data-testid="reader-viewport"]').focus();
    });
    await browser.keys('Escape');
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
      timeoutMsg: 'Escape did not close the TOC drawer',
    });
  });
});
