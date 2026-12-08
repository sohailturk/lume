import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { openFixture, readerSnapshot, waitForReady, waitForText, waitForToast } from '../helpers.js';

describe('Error handling for corrupt books', () => {
  it('shows a clear error toast for fixtures/corrupt.epub without crashing and recovers on the next valid book', async () => {
    await openFixture('corrupt.epub');
    const toast = await waitForToast();
    assert.match(toast.toastText, /Could not open book/);
    assert.match(toast.toastText, /corrupt\.epub/);
    assert.match(toast.toastText, /not a valid EPUB/i);
    assert.equal(toast.viewExists, false, 'no broken viewer is left behind');
    assert.equal(toast.loadingVisible, false);
    assert.equal(toast.pageTitle, 'Lume');

    const toastEl = await $('[data-testid="error-toast"]');
    assert.equal(await toastEl.getAttribute('role'), 'alert');
    assert.equal(await toastEl.isDisplayed(), true);
    const errorHeading = await $('h1');
    assert.equal(await errorHeading.getText(), 'Book could not be opened');

    // Dismissing the toast works.
    await $('[data-testid="error-toast-dismiss"]').click();
    await browser.waitUntil(
      async () => !(await readerSnapshot()).toastVisible,
      { timeout: 5000, timeoutMsg: 'Error toast did not dismiss' },
    );

    // The app is still alive and can open a valid book.
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const snap = await readerSnapshot();
    assert.equal(snap.toastVisible, false);
    assert.equal(snap.pageTitle, 'Lume');
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-code.epub');
  });

  it('shows a clear error toast when a path cannot be read', async () => {
    const missing = path.join(os.tmpdir(), 'lume-missing-book-does-not-exist.epub');
    await browser.execute((missingPath) => {
      window.dispatchEvent(new CustomEvent('lume:open-file', { detail: { path: missingPath } }));
    }, missing);
    const toast = await waitForToast();
    assert.match(toast.toastText, /Could not open book/);
    assert.match(toast.toastText, /lume-missing-book-does-not-exist\.epub/);
    assert.match(toast.toastText, /could not be read|cannot open/i);
    assert.equal(toast.viewExists, false);
    assert.equal(toast.loadingVisible, false);
    assert.equal(toast.pageTitle, 'Lume');
  });
});
