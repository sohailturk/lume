import assert from 'node:assert/strict';
import {
  fixedSnapshot,
  markdownSnapshot,
  openFixture,
  readerSnapshot,
  waitForFixedReady,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function assertScriptIsolated(name, expectedTitle) {
  await openFixture(name);
  await waitForReady();
  await waitForText('LUME_SCRIPT_STATIC');
  await browser.pause(500);

  const snap = await readerSnapshot();
  assert.match(snap.text, /LUME_SCRIPT_STATIC/, name);
  assert.doesNotMatch(snap.text, /SCRIPT EXECUTED/, `${name} script changed the DOM`);
  assert.equal(snap.scriptTarget, 'JavaScript did not execute.', name);
  assert.equal(snap.scriptRanSet, false, `${name} script reached window.top`);
  assert.equal(snap.scriptRanValue, null, name);
  assert.equal(snap.pageTitle, 'Lume', `${name} script changed the app title`);
  assert.notEqual(snap.htmlTitle, 'PWNED', `${name} script changed the document title`);
  if (expectedTitle) assert.equal(snap.htmlTitle, expectedTitle, `${name} title`);

  const iframe = await browser.execute(() => {
    const view = document.querySelector('foliate-view');
    const contents = view?.renderer?.getContents?.() ?? [];
    const doc = contents[0]?.doc ?? null;
    const win = doc?.defaultView ?? null;
    return {
      markerSet: win ? '__LUME_SCRIPT_RAN__' in win : true,
      title: doc?.title ?? null,
      target: doc?.getElementById('script-target')?.textContent ?? null,
    };
  });
  assert.equal(iframe.markerSet, false, `${name} script reached the chapter window`);
  assert.notEqual(iframe.title, 'PWNED', `${name} script changed the chapter title`);
  assert.equal(iframe.target, 'JavaScript did not execute.', name);
}

describe('Stage 7 script isolation across new formats', () => {
  it('blocks scripts inside MOBI and AZW3 fixtures', async () => {
    await assertScriptIsolated('script-test.mobi');
    await assertScriptIsolated('script-test.azw3');
  });

  it('blocks scripts and event handlers inside FB2 fixtures', async () => {
    await assertScriptIsolated('script-test.fb2');
  });

  it('blocks scripts inside CBZ fixtures', async () => {
    await openFixture('script-test.cbz');
    await waitForFixedReady();
    await browser.pause(500);
    const snap = await readerSnapshot();
    assert.equal(snap.scriptRanSet, false, 'CBZ script reached window.top');
    assert.equal(snap.scriptRanValue, null);
    assert.equal(snap.pageTitle, 'Lume');
    const state = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      const contents = view?.renderer?.getContents?.() ?? [];
      let scripts = 0;
      let images = 0;
      let markers = 0;
      let width = 0;
      for (const content of contents) {
        const doc = content?.doc;
        if (!doc) continue;
        scripts += doc.querySelectorAll('script').length;
        const img = doc.querySelector('img');
        if (img) {
          images += 1;
          width = img.naturalWidth;
        }
        const win = doc.defaultView;
        if (win && '__LUME_SCRIPT_RAN__' in win) markers += 1;
      }
      return { scripts, images, markers, width };
    });
    assert.equal(state.scripts, 0, 'CBZ page documents contain no script elements');
    assert.equal(state.markers, 0, 'CBZ script reached an iframe window');
    assert.equal(state.images, 1, 'the SVG page renders as an image');
    assert.equal(state.width, 300, 'the SVG image loaded');
    assert.equal((await fixedSnapshot()).toastVisible, false);
  });

  it('keeps scripts and event-handler markup literal inside TXT fixtures', async () => {
    await openFixture('script-test.txt');
    await waitForMarkdownReady();
    await browser.pause(500);
    const snap = await markdownSnapshot();
    assert.equal(snap.toastVisible, false);
    assert.equal(snap.pageTitle, 'Lume');
    assert.match(snap.text, /LUME_SCRIPT_STATIC/);
    assert.match(snap.text, /<script>window\.top\.__LUME_SCRIPT_RAN__ = true/);
    assert.match(snap.text, /<img src=x onerror=/);
    assert.match(snap.text, /# Not a heading/);
    assert.equal(snap.lightDomMarkdownCount, 0);
    const state = await browser.execute(() => {
      const host = document.querySelector('[data-testid="markdown-surface"]');
      const root = host?.shadowRoot ?? null;
      const article = root?.querySelector('[data-testid="markdown-content"]');
      return {
        renderMode: article?.dataset.renderMode ?? null,
        dangerous: article?.querySelectorAll('script,img,h1').length ?? -1,
        lightMarkdown: document.querySelectorAll('.lume-markdown').length,
        marker: '__LUME_SCRIPT_RAN__' in window,
      };
    });
    assert.equal(state.renderMode, 'plain');
    assert.equal(state.dangerous, 0, 'TXT creates only text nodes');
    assert.equal(state.lightMarkdown, 0, 'TXT content stays inside the Shadow DOM');
    assert.equal(state.marker, false, 'TXT script reached the app window');
    assert.equal(snap.scriptRanSet, false);
  });
});
