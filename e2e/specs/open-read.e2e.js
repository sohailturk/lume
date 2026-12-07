import assert from 'node:assert/strict';
import { fixturePath, openFixture, readerSnapshot, waitForReady, waitForText } from '../helpers.js';

describe('Open and read an EPUB', () => {
  it('opens fixtures/sample-code.epub through the open flow and renders its chapters', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    const name = await $('[data-testid="book-name"]');
    assert.equal(await name.getText(), 'sample-code.epub');

    const snap = await readerSnapshot();
    assert.equal(snap.viewExists, true);
    assert.equal(snap.index, 0);
    assert.equal(snap.rendererFlow, 'paginated');
    assert.match(snap.text, /Chapter 1: Getting Started/);
    assert.equal(snap.activeTestId, 'reader-viewport');

    // The toolbar enables navigation once the book is ready.
    for (const testId of ['toc-toggle-button', 'prev-page-button', 'next-page-button', 'mode-toggle-button']) {
      assert.equal(await $(`[data-testid="${testId}"]`).isEnabled(), true, testId);
    }
  });

  it('shows a loading state while a large book parses and then renders it', async () => {
    const largePath = fixturePath('large.epub');
    const sawLoading = await browser.execute((p) => new Promise((resolve) => {
      let saw = false;
      const observer = new MutationObserver(() => {
        if (document.querySelector('[data-testid="loading-indicator"]')) saw = true;
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const started = performance.now();
      window.__LUME_E2E__.openFileByPath(p).then(() => {
        const check = () => {
          if (saw) {
            observer.disconnect();
            resolve(true);
          } else if (performance.now() - started > 15000) {
            observer.disconnect();
            resolve(false);
          } else {
            setTimeout(check, 20);
          }
        };
        check();
      });
    }), largePath);
    assert.equal(sawLoading, true, 'loading indicator should be rendered while parsing large.epub');
    await waitForReady(60000);
    await waitForText('LUME_LARGE_CHAPTER_1');

    const snap = await readerSnapshot();
    assert.equal(snap.loadingVisible, false);
    assert.equal(snap.rendererFlow, 'paginated');
  });
});
