import assert from 'node:assert/strict';
import { openFixture, waitForReady, waitForText } from '../helpers.js';

const tocLabels = () => browser.execute(() =>
  Array.from(document.querySelectorAll('[data-testid="toc-item"]'))
    .map((element) => (element.textContent ?? '').trim()),
);

describe('Table of contents drawer', () => {
  it('opens, lists chapters, filters, and jumps to the clicked chapter', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    const drawer = await $('[data-testid="toc-drawer"]');
    assert.equal(await drawer.isExisting(), false, 'drawer starts collapsed');
    assert.equal(await $('[data-testid="toc-toggle-button"]').getAttribute('aria-expanded'), 'false');

    // Open the collapsible TOC drawer.
    await $('[data-testid="toc-toggle-button"]').click();
    await drawer.waitForDisplayed({ timeout: 5000 });
    assert.equal(await $('[data-testid="toc-toggle-button"]').getAttribute('aria-expanded'), 'true');
    assert.deepEqual(
      await tocLabels(),
      ['Getting Started', 'Long Code Lines', 'Unknown Language'],
    );

    // Typing in the filter narrows the list without navigating.
    const filter = await $('[data-testid="toc-filter-input"]');
    await filter.setValue('unknown');
    await browser.waitUntil(
      async () => (await tocLabels()).length === 1,
      { timeout: 5000, timeoutMsg: 'TOC filter did not narrow to one item' },
    );
    assert.deepEqual(await tocLabels(), ['Unknown Language']);
    // Clear the input like a user would (Ctrl+A, Backspace) so React sees the change.
    await filter.click();
    await browser.keys(['Control', 'a']);
    await browser.keys('Backspace');
    await browser.waitUntil(
      async () => (await tocLabels()).length === 3,
      { timeout: 5000, timeoutMsg: 'Clearing the TOC filter did not restore all items' },
    );

    // Clicking a chapter jumps there and closes the drawer.
    await $('[data-toc-href="OEBPS/text/ch3.xhtml"]').click();
    await waitForText('LUME_CH3_MARKER');
    await browser.waitUntil(
      async () => !(await $('[data-testid="toc-drawer"]').isExisting()),
      { timeout: 5000, timeoutMsg: 'TOC drawer did not close after selecting a chapter' },
    );
    let index = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      return view.renderer.getContents()[0]?.index ?? null;
    });
    assert.equal(index, 2, 'should be on chapter 3 after TOC jump');

    // Open again and jump to the middle chapter.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-toc-href="OEBPS/text/ch2.xhtml"]').click();
    await waitForText('LUME_CH2_MARKER');
    await browser.waitUntil(
      async () => !(await $('[data-testid="toc-drawer"]').isExisting()),
      { timeout: 5000, timeoutMsg: 'TOC drawer did not close after selecting chapter 2' },
    );
    index = await browser.execute(() => {
      const view = document.querySelector('foliate-view');
      return view.renderer.getContents()[0]?.index ?? null;
    });
    assert.equal(index, 1, 'should be on chapter 2 after TOC jump');

    // The close button collapses the drawer without navigating.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    await $('[data-testid="toc-close-button"]').click();
    await browser.waitUntil(
      async () => !(await $('[data-testid="toc-drawer"]').isExisting()),
      { timeout: 5000, timeoutMsg: 'TOC drawer did not close via its close button' },
    );
    assert.equal(await $('[data-testid="toc-toggle-button"]').getAttribute('aria-expanded'), 'false');
  });
});
