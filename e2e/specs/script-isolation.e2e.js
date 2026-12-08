import assert from 'node:assert/strict';
import { openFixture, readerSnapshot, waitForReady, waitForText } from '../helpers.js';

describe('EPUB script isolation', () => {
  it('does not execute JavaScript inside fixtures/script-test.epub', async () => {
    await openFixture('script-test.epub');
    await waitForReady();
    await waitForText('LUME_SCRIPT_STATIC');
    // Give inline handlers and DOMContentLoaded scripts time to (not) run.
    await browser.pause(500);

    const snap = await readerSnapshot();
    assert.match(snap.text, /LUME_SCRIPT_STATIC/);
    assert.doesNotMatch(snap.text, /SCRIPT EXECUTED/);
    assert.equal(snap.scriptTarget, 'JavaScript did not execute.');
    assert.equal(snap.scriptRanSet, false, 'inline script must not reach window.top');
    assert.equal(snap.scriptRanValue, null);
    assert.equal(snap.pageTitle, 'Lume', 'EPUB script must not change the app title');
    assert.equal(snap.htmlTitle, 'Script Test', 'EPUB script must not change the chapter title');

    // Also inspect from inside the chapter iframe: its own window must not carry
    // the marker the script would have set, and no script-created flag exists.
    const iframeState = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      const contents = view?.renderer?.getContents?.() ?? [];
      const doc = contents[0]?.doc ?? null;
      const win = doc?.defaultView ?? null;
      return {
        title: doc?.title ?? null,
        target: doc?.getElementById('script-target')?.textContent ?? null,
        iframeMarkerSet: win ? '__LUME_SCRIPT_RAN__' in win : true,
        bodyOnloadAttribute: doc?.body?.getAttribute('onload') ?? null,
      };
    });
    assert.equal(iframeState.title, 'Script Test');
    assert.equal(iframeState.target, 'JavaScript did not execute.');
    assert.equal(iframeState.iframeMarkerSet, false);
  });
});
