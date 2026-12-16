import assert from 'node:assert/strict';
import {
  openFixture,
  resetProgress,
  readerSnapshot,
  storedPreference,
  waitForReady,
  waitForText,
} from '../helpers.js';

const storedMode = () => storedPreference('readingMode');

async function waitForMode(expected) {
  await browser.waitUntil(
    async () => {
      const button = $('[data-testid="mode-toggle-button"]');
      const snap = await readerSnapshot();
      return (await button.getAttribute('data-mode')) === expected
        && snap.rendererFlow === (expected === 'scroll' ? 'scrolled' : 'paginated');
    },
    { timeout: 10000, interval: 100, timeoutMsg: `Renderer did not switch to ${expected} mode` },
  );
}

describe('Paginated <-> scrolled mode', () => {
  it('toggles the renderer and persists the choice across an app restart', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    const button = await $('[data-testid="mode-toggle-button"]');
    if ((await button.getAttribute('data-mode')) !== 'paginated') {
      await button.click();
      await waitForMode('paginated');
    }
    assert.equal(await button.getAttribute('data-mode'), 'paginated');
    assert.ok(
      [null, 'paginated'].includes(await storedMode()),
      'before the first toggle the stored mode is either unset (default) or paginated',
    );

    // Paginated -> scrolled.
    await button.click();
    await waitForMode('scroll');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.match(await button.getText(), /Scrolled/);
    await browser.waitUntil(async () => (await storedMode()) === 'scroll', {
      timeout: 5000,
      timeoutMsg: 'scrolled mode was not persisted to SQLite',
    });
    // Chapter text is still readable in scrolled mode.
    assert.match((await readerSnapshot()).text, /LUME_CH1_MARKER/);

    // Scrolled -> paginated.
    await button.click();
    await waitForMode('paginated');
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    assert.match(await button.getText(), /Paginated/);
    await browser.waitUntil(async () => (await storedMode()) === 'paginated', {
      timeout: 5000,
      timeoutMsg: 'paginated mode was not persisted to SQLite',
    });

    // Set scrolled, then restart the web app. Preferences live in SQLite in
    // the e2e data dir, so they survive the reload; a real two-process restart
    // is verified separately by scripts/verify-stage1-persistence.mjs.
    await button.click();
    await waitForMode('scroll');
    await browser.waitUntil(async () => (await storedMode()) === 'scroll', { timeout: 5000 });

    await browser.refresh();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 30000 });
    assert.equal(await storedMode(), 'scroll', 'persisted mode survives the restart in SQLite');
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    // Fresh app state: the mode is hydrated before any book is opened.
    const restarted = await $('[data-testid="mode-toggle-button"]');
    await restarted.waitForDisplayed({ timeout: 30000 });
    await browser.waitUntil(
      async () => (await restarted.getAttribute('data-mode')) === 'scroll',
      { timeout: 10000, timeoutMsg: 'Persisted scrolled mode was not restored after restart' },
    );
    assert.equal(await restarted.getAttribute('aria-pressed'), 'true');
    assert.equal(await storedMode(), 'scroll');

    // Opening a book after the restart keeps scrolled mode.
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await waitForMode('scroll');
    assert.equal(await restarted.getAttribute('data-mode'), 'scroll');

    // Reset persisted state to the default for later specs.
    await restarted.click();
    await waitForMode('paginated');
    await browser.waitUntil(async () => (await storedMode()) === 'paginated', { timeout: 5000 });
  });
});
