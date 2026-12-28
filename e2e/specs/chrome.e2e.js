import assert from 'node:assert/strict';
import {
  goToLibrary,
  openFixture,
  readerSnapshot,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function actualFullscreen() {
  return browser.execute(() => {
    const internals = window.__TAURI_INTERNALS__;
    const label = internals.metadata?.currentWindow?.label ?? 'main';
    return internals.invoke('plugin:window|is_fullscreen', { label });
  });
}

async function setActualFullscreen(value) {
  return browser.execute((next) => {
    const internals = window.__TAURI_INTERNALS__;
    const label = internals.metadata?.currentWindow?.label ?? 'main';
    return internals.invoke('plugin:window|set_fullscreen', { label, value: next });
  }, value);
}

async function rectOf(selector) {
  return browser.execute((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, selector);
}

describe('Fullscreen and collapsible top bar', () => {
  it('hides and restores the top bar with arrow controls in the reader and library', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    const topBar = await $('[data-testid="top-bar"]');
    await topBar.waitForDisplayed({ timeout: 5000 });
    const hideButton = await $('[data-testid="topbar-hide-button"]');
    await hideButton.waitForDisplayed({ timeout: 5000 });
    assert.equal(await hideButton.getAttribute('aria-label'), 'Hide top bar');
    assert.equal(
      await hideButton.$('svg[data-icon="panel-hide"]').isExisting(),
      true,
      'Hide top bar button shows the panel-hide icon',
    );

    const viewportBefore = await rectOf('[data-testid="reader-viewport"]');
    await hideButton.click();
    await browser.waitUntil(
      async () => !(await $('[data-testid="top-bar"]').isExisting()),
      { timeout: 5000, timeoutMsg: 'Top bar was not hidden' },
    );
    const showButton = await $('[data-testid="topbar-show-button"]');
    await showButton.waitForDisplayed({ timeout: 5000 });
    assert.equal(await showButton.getAttribute('aria-label'), 'Show top bar');
    assert.match(await showButton.getText(), /Show bar/);
    assert.equal(
      await showButton.$('svg[data-icon="panel-show"]').isExisting(),
      true,
      'Show top bar button shows the panel-show icon',
    );

    const viewportAfter = await rectOf('[data-testid="reader-viewport"]');
    assert.ok(
      viewportAfter.y < viewportBefore.y && viewportAfter.height > viewportBefore.height,
      `Reader viewport should reclaim the top bar space (before y=${viewportBefore.y} h=${viewportBefore.height}, after y=${viewportAfter.y} h=${viewportAfter.height})`,
    );
    assert.match((await readerSnapshot()).text, /LUME_CH1_MARKER/, 'Book stays visible while the top bar is hidden');

    await showButton.click();
    await topBar.waitForDisplayed({ timeout: 5000 });
    assert.equal(await $('[data-testid="topbar-show-button"]').isExisting(), false);
    const viewportRestored = await rectOf('[data-testid="reader-viewport"]');
    assert.ok(
      viewportRestored.y > viewportAfter.y && viewportRestored.height < viewportAfter.height,
      'Reader viewport shrinks back when the top bar is restored',
    );

    await goToLibrary();
    const libraryBar = await $('[data-testid="top-bar"]');
    await libraryBar.waitForDisplayed({ timeout: 5000 });
    await $('[data-testid="topbar-hide-button"]').click();
    await browser.waitUntil(
      async () => !(await $('[data-testid="top-bar"]').isExisting()),
      { timeout: 5000, timeoutMsg: 'Library top bar was not hidden' },
    );
    const libraryShow = await $('[data-testid="topbar-show-button"]');
    await libraryShow.waitForDisplayed({ timeout: 5000 });
    assert.equal(await $('[data-testid="library-grid"]').isDisplayed(), true);
    await libraryShow.click();
    await $('[data-testid="top-bar"]').waitForDisplayed({ timeout: 5000 });
    assert.equal(await $('[data-testid="library-add-button"]').isDisplayed(), true);
  });

  it('toggles real window fullscreen with the button, F11, and Escape', async () => {
    try {
      const button = await $('[data-testid="fullscreen-toggle-button"]');
      await button.waitForDisplayed({ timeout: 5000 });
      await button.waitForEnabled({ timeout: 5000 });
      assert.equal(await button.getAttribute('data-fullscreen'), 'false');
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      assert.equal(await actualFullscreen(), false);

      await button.click();
      await browser.waitUntil(
        async () =>
          (await actualFullscreen()) === true &&
          (await button.getAttribute('data-fullscreen')) === 'true',
        { timeout: 10000, interval: 150, timeoutMsg: 'Fullscreen button did not enter fullscreen' },
      );
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      assert.match(await button.getText(), /Exit Fullscreen/);

      // F11 exits fullscreen, then enters it again.
      await browser.keys('F11');
      await browser.waitUntil(
        async () =>
          (await actualFullscreen()) === false &&
          (await button.getAttribute('data-fullscreen')) === 'false',
        { timeout: 10000, interval: 150, timeoutMsg: 'F11 did not exit fullscreen' },
      );
      assert.match(await button.getText(), /^Fullscreen$/);

      await browser.keys('F11');
      await browser.waitUntil(
        async () =>
          (await actualFullscreen()) === true &&
          (await button.getAttribute('data-fullscreen')) === 'true',
        { timeout: 10000, interval: 150, timeoutMsg: 'F11 did not enter fullscreen' },
      );

      // Escape exits fullscreen when no drawer or panel is open.
      await browser.keys('Escape');
      await browser.waitUntil(
        async () =>
          (await actualFullscreen()) === false &&
          (await button.getAttribute('data-fullscreen')) === 'false',
        { timeout: 10000, interval: 150, timeoutMsg: 'Escape did not exit fullscreen' },
      );

      await button.click();
      await browser.waitUntil(
        async () => (await actualFullscreen()) === true,
        { timeout: 10000, interval: 150, timeoutMsg: 'Fullscreen button did not enter fullscreen again' },
      );
      await button.click();
      await browser.waitUntil(
        async () =>
          (await actualFullscreen()) === false &&
          (await button.getAttribute('data-fullscreen')) === 'false',
        { timeout: 10000, interval: 150, timeoutMsg: 'Fullscreen button did not exit fullscreen' },
      );
    } finally {
      if (await actualFullscreen()) {
        await setActualFullscreen(false);
      }
    }
  });
});
