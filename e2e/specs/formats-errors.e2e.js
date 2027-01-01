import assert from 'node:assert/strict';
import {
  invokeFromPage,
  openFixture,
  readerSnapshot,
  waitForMarkdownReady,
  waitForToast,
} from '../helpers.js';

async function dismissToast() {
  await $('[data-testid="error-toast-dismiss"]').click();
  await browser.waitUntil(
    async () => !(await readerSnapshot()).toastVisible,
    { timeout: 5000, timeoutMsg: 'Error toast did not dismiss' },
  );
}

describe('Stage 7 corrupt and DRM-protected files', () => {
  it('shows clear error toasts for corrupt and DRM-protected files without crashing', async () => {
    const cases = [
      ['corrupt.mobi', /not a valid MOBI/i],
      ['corrupt.azw3', /not a valid AZW3/i],
      ['corrupt.fb2', /malformed XML/i],
      ['corrupt.cbz', /not a valid CBZ/i],
      ['corrupt.txt', /not a valid plain-text file/i],
      ['drm.mobi', /DRM-protected/i],
      ['drm.azw3', /DRM-protected/i],
    ];
    for (const [name, pattern] of cases) {
      await openFixture(name);
      const toast = await waitForToast();
      assert.match(toast.toastText, /Could not open book/, name);
      assert.match(toast.toastText, pattern, `${name} toast message`);
      assert.match(toast.toastText, new RegExp(name.replace('.', '\\.')), `${name} named in toast`);
      if (name.startsWith('drm.')) {
        assert.match(toast.toastText, /does not remove DRM/i, `${name} explains no DRM removal`);
        assert.doesNotMatch(toast.toastText, /decrypt(ed|ing)? successfully/i);
      }
      assert.equal(toast.viewExists, false, `${name} leaves no broken viewer`);
      assert.equal(toast.loadingVisible, false, `${name} is not stuck loading`);
      assert.equal(toast.pageTitle, 'Lume');
      const toastEl = await $('[data-testid="error-toast"]');
      assert.equal(await toastEl.getAttribute('role'), 'alert');
      await dismissToast();
    }

    // Failed opens must not add books to the library.
    const books = await invokeFromPage('list_books', {});
    assert.equal(books.length, 0, 'corrupt/DRM files are not imported into the library');

    // The app still opens a valid book after all failures.
    await openFixture('sample-code.epub');
    const toast = await $('[data-testid="error-toast"]');
    assert.equal(await toast.isExisting(), false);
    await browser.waitUntil(
      async () => (await readerSnapshot()).text.includes('LUME_CH1_MARKER'),
      { timeout: 20000, interval: 120, timeoutMsg: 'Valid EPUB did not open after error cases' },
    );

    await openFixture('sample.txt');
    await waitForMarkdownReady();
    assert.equal((await readerSnapshot()).toastVisible, false);
  });
});
