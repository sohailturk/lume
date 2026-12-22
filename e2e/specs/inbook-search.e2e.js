import assert from 'node:assert/strict';
import {
  markdownSnapshot,
  openFixture,
  readerSnapshot,
  resetProgress,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function waitForSearchPanel() {
  const panel = await $('[data-testid="search-panel"]');
  await panel.waitForDisplayed({ timeout: 5000 });
  return panel;
}

async function searchInBook(query) {
  const input = await $('[data-testid="inbook-search-input"]');
  await input.waitForDisplayed({ timeout: 5000 });
  await input.click();
  await input.setValue(query);
}

async function waitForResults(minCount = 1, timeout = 10000) {
  await browser.waitUntil(
    async () => (await $$('[data-testid="inbook-search-result"]')).length >= minCount,
    { timeout, interval: 120, timeoutMsg: `Timed out waiting for ${minCount} in-book search result(s)` },
  );
  return $$('[data-testid="inbook-search-result"]');
}

describe('Stage 6 in-book search', () => {
  it('finds a known string in an EPUB, shows the snippet, and clicking the result jumps to the match', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    await $('[data-testid="search-toggle-button"]').click();
    await waitForSearchPanel();
    const input = await $('[data-testid="inbook-search-input"]');
    await browser.waitUntil(
      async () => (await browser.execute(() => document.activeElement?.getAttribute('data-testid'))) === 'inbook-search-input',
      { timeout: 5000, timeoutMsg: 'Search input did not receive focus' },
    );
    assert.equal(await input.getAttribute('type'), 'search');

    await searchInBook('LUME_CH3_MARKER');
    const results = await waitForResults(1);
    assert.ok(results.length >= 1, 'search found the chapter 3 marker');
    const snippet = await results[0].$('[data-testid="inbook-search-snippet"]');
    assert.match(await snippet.getText(), /LUME_CH3_MARKER/);
    const label = await results[0].getAttribute('data-result-label');
    assert.match(label, /Unknown Language|Chapter 3/i, `unexpected result label: ${label}`);

    const before = await readerSnapshot();
    assert.equal(before.index, 0);
    await results[0].click();
    await waitForText('LUME_CH3_MARKER');
    await browser.waitUntil(
      async () => (await readerSnapshot()).index === 2,
      { timeout: 8000, interval: 120, timeoutMsg: 'Clicking a search result did not jump to chapter 3' },
    );
    assert.equal(await results[0].getAttribute('aria-current'), 'true');

    // Searching for text that does not exist reports "No matches".
    await searchInBook('definitely-not-present-in-this-book');
    await browser.waitUntil(
      async () => (await $('[data-testid="inbook-search-status"]').getText()) === 'No matches',
      { timeout: 8000, timeoutMsg: 'Search did not report no matches' },
    );
    assert.equal((await $$('[data-testid="inbook-search-result"]')).length, 0);
  });

  it('finds a known string in Markdown and clicking the result jumps to it', async () => {
    await resetProgress('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();

    // Ensure paginated mode so the jump manifests as a page change.
    const modeButton = await $('[data-testid="mode-toggle-button"]');
    if ((await modeButton.getAttribute('data-mode')) !== 'paginated') {
      await modeButton.click();
      await browser.waitUntil(
        async () => (await markdownSnapshot()).mode === 'paginated',
        { timeout: 5000, timeoutMsg: 'Could not switch Markdown to paginated mode' },
      );
    }
    const before = await markdownSnapshot();
    assert.equal(before.scrollLeft, 0);

    await $('[data-testid="search-toggle-button"]').click();
    await waitForSearchPanel();
    await searchInBook('The image lives at');
    const results = await waitForResults(1);
    assert.match(await results[0].getText(), /The image lives at/);

    await results[0].click();
    await browser.waitUntil(
      async () => {
        const snap = await markdownSnapshot();
        return snap.scrollLeft > 0 || snap.scrollTop > 0;
      },
      { timeout: 8000, interval: 120, timeoutMsg: 'Clicking a Markdown search result did not scroll to it' },
    );
    const after = await markdownSnapshot();
    assert.equal(after.surfaceExists, true);
    assert.equal(after.toastVisible, false, 'jumping must not show an error toast');
    assert.equal(await results[0].getAttribute('aria-current'), 'true');
  });
});
