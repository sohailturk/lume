import assert from 'node:assert/strict';
import {
  findBook,
  fixedSnapshot,
  goToLibrary,
  openCardByFormat,
  openFixture,
  waitForFixedReady,
  waitForProgress,
} from '../helpers.js';

async function waitForPage(label, width, timeout = 10000) {
  let last = null;
  await browser.waitUntil(
    async () => {
      last = await fixedSnapshot();
      return last.tocLabel === label && last.imageWidths.includes(width);
    },
    { timeout, interval: 120, timeoutMsg: `CBZ page ${label} (${width}px) not shown; last ${JSON.stringify(last)}` },
  );
  return last;
}

describe('Stage 7 CBZ fixed-layout comics', () => {
  it('renders pages in order, navigates, restores position and hides unsupported features', async () => {
    await openFixture('sample.cbz');
    await waitForFixedReady();
    const first = await waitForPage('01-page.png', 300);
    assert.equal(first.fixed, true, 'CBZ uses the fixed-layout renderer');
    assert.equal(first.naturalHeight, 450);
    assert.deepEqual(first.imageWidths, [300], 'page 1 is shown alone');

    // Text search, highlights and reflow controls do not work for image pages.
    for (const id of [
      'search-toggle-button',
      'annotations-toggle-button',
      'mode-toggle-button',
      'export-annotations-button',
    ]) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), false, `${id} is hidden for CBZ`);
    }
    for (const id of ['toc-toggle-button', 'prev-page-button', 'next-page-button']) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), true, `${id} is shown for CBZ`);
    }

    // In a landscape window foliate-js shows pages 2 and 3 as a two-page spread.
    await $('[data-testid="next-page-button"]').click();
    const second = await waitForPage('02-page.png', 340);
    assert.deepEqual(second.imageWidths, [340, 380], 'pages 2 and 3 are shown in order');
    await $('[data-testid="prev-page-button"]').click();
    await waitForPage('01-page.png', 300);
    await browser.keys('ArrowRight');
    await waitForPage('02-page.png', 340);
    await browser.keys('ArrowLeft');
    await waitForPage('01-page.png', 300);

    // TOC lists the image pages and jumps to the chosen page.
    await $('[data-testid="toc-toggle-button"]').click();
    await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
    const labels = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid="toc-item"]')).map((element) =>
        (element.textContent ?? '').trim(),
      ),
    );
    assert.deepEqual(labels, ['01-page.png', '02-page.png', '03-page.png']);
    await browser.execute(() => {
      const item = Array.from(document.querySelectorAll('[data-testid="toc-item"]')).find(
        (element) => (element.textContent ?? '').trim() === '03-page.png',
      );
      item.click();
    });
    await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
      timeout: 5000,
    });
    const third = await waitForPage('03-page.png', 380);
    assert.deepEqual(third.imageWidths, [340, 380]);

    const book = await findBook('sample.cbz');
    assert.ok(book, 'sample.cbz is in the library');
    const saved = await waitForProgress(
      book.id,
      (progress) => typeof progress.cfi === 'string' && progress.cfi.length > 0,
    );
    assert.match(saved.cfi, /^epubcfi\(/);

    // Reopening from the library restores the same comic page.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCardByFormat('cbz');
    await waitForFixedReady();
    const restored = await waitForPage('03-page.png', 380, 15000);
    assert.equal(restored.fixed, true);
    assert.equal(
      await $('[data-testid="search-toggle-button"]').isExisting(),
      false,
      'unsupported features stay hidden after reopening',
    );
  });
});
