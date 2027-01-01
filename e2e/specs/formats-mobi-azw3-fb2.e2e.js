import assert from 'node:assert/strict';
import {
  findBook,
  goToLibrary,
  openCardByFormat,
  openFixture,
  selectFoliateText,
  waitForAnnotationCount,
  waitForProgress,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function tocItems() {
  await $('[data-testid="toc-toggle-button"]').click();
  await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[data-testid="toc-item"]')).map((element) => ({
      label: (element.textContent ?? '').trim(),
      href: element.getAttribute('data-toc-href'),
    })),
  );
}

async function clickTocLabel(label) {
  await browser.execute((text) => {
    const item = Array.from(document.querySelectorAll('[data-testid="toc-item"]')).find(
      (element) => (element.textContent ?? '').trim() === text,
    );
    if (!item) throw new Error(`TOC item not found: ${text}`);
    item.click();
  }, label);
  await browser.waitUntil(async () => !(await $('[data-testid="toc-drawer"]').isExisting()), {
    timeout: 5000,
    timeoutMsg: 'TOC drawer did not close after selecting a chapter',
  });
}

async function lastLocation() {
  return browser.execute(() => {
    const view = document.querySelector('foliate-view');
    return view?.lastLocation
      ? {
          cfi: view.lastLocation.cfi,
          toc: view.lastLocation.tocItem?.label ?? null,
          index: view.lastLocation.section?.current ?? null,
        }
      : null;
  });
}

async function waitForTocLabel(label, timeout = 10000) {
  let last = null;
  await browser.waitUntil(
    async () => {
      last = await lastLocation();
      return last?.toc === label;
    },
    { timeout, interval: 120, timeoutMsg: `Timed out waiting for TOC label ${label}; last ${JSON.stringify(last)}` },
  );
  return last;
}

async function openSearchAndFind(query) {
  await $('[data-testid="search-toggle-button"]').click();
  const input = await $('[data-testid="inbook-search-input"]');
  await input.waitForDisplayed({ timeout: 5000 });
  await input.click();
  await input.setValue(query);
  await browser.waitUntil(
    async () => (await $$('[data-testid="inbook-search-result"]')).length >= 1,
    { timeout: 10000, interval: 120, timeoutMsg: `No in-book search results for ${query}` },
  );
  return $$('[data-testid="inbook-search-result"]');
}

async function closeSearch() {
  if (await $('[data-testid="search-panel"]').isExisting()) {
    await $('[data-testid="search-close-button"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="search-panel"]').isExisting()), {
      timeout: 5000,
    });
  }
}

async function createHighlight(needle, note) {
  await selectFoliateText(needle);
  const toolbar = await $('[data-testid="highlight-toolbar"]');
  await toolbar.waitForDisplayed({ timeout: 5000 });
  if (note) {
    await $('[data-testid="highlight-note-input"]').setValue(note);
  }
  await $('[data-testid="highlight-color-yellow"]').click();
  await browser.waitUntil(async () => !(await $('[data-testid="highlight-toolbar"]').isExisting()), {
    timeout: 8000,
    timeoutMsg: 'Highlight toolbar did not close after creating a highlight',
  });
}

async function overlayGroupCount() {
  return browser.execute(() => {
    const view = document.querySelector('foliate-view');
    const contents = view?.renderer?.getContents?.() ?? [];
    let count = 0;
    for (const content of contents) {
      const svg = content?.overlayer?.element;
      if (svg) count += svg.querySelectorAll('g').length;
    }
    return count;
  });
}

async function reopenAndWaitForToc(format, label, timeout = 15000) {
  await goToLibrary();
  await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
  await openCardByFormat(format);
  await waitForReady();
  return waitForTocLabel(label, timeout);
}

describe('Stage 7 MOBI, AZW3 and FB2 reading features', () => {
  it('supports TOC, search, highlights and reading position for MOBI', async () => {
    await openFixture('sample.mobi');
    await waitForReady();
    await waitForText('LUME_MOBI_CH1_MARKER');

    for (const id of [
      'toc-toggle-button',
      'search-toggle-button',
      'annotations-toggle-button',
      'mode-toggle-button',
    ]) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), true, `${id} is shown for MOBI`);
    }

    const toc = await tocItems();
    assert.deepEqual(
      toc.map((item) => item.label),
      ['Chapter 1: MOBI Start', 'Chapter 2: MOBI End'],
    );
    await clickTocLabel('Chapter 2: MOBI End');
    await waitForText('LUME_MOBI_CH2_MARKER');
    await waitForTocLabel('Chapter 2: MOBI End');

    const results = await openSearchAndFind('Searchable MOBI phrase');
    assert.ok(results.length >= 1, 'MOBI search found a result');
    const snippet = await results[0].$('[data-testid="inbook-search-snippet"]').getText();
    assert.match(snippet, /Searchable MOBI phrase/);
    await results[0].click();
    await browser.waitUntil(async () => (await results[0].getAttribute('aria-current')) === 'true', {
      timeout: 5000,
    });
    await closeSearch();

    const book = await findBook('sample.mobi');
    assert.ok(book, 'sample.mobi is in the library');
    await createHighlight('Searchable MOBI phrase', 'MOBI highlight note');
    const annotations = await waitForAnnotationCount(book.id, 1);
    assert.equal(annotations[0].selectedText, 'Searchable MOBI phrase');
    assert.equal(annotations[0].note, 'MOBI highlight note');
    assert.match(annotations[0].anchor, /^epubcfi\(/, 'MOBI highlight anchor is a CFI');
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'MOBI highlight overlay was not drawn',
    });

    const saved = await waitForProgress(
      book.id,
      (progress) => typeof progress.cfi === 'string' && progress.cfi.length > 0,
    );
    assert.match(saved.cfi, /^epubcfi\(/);

    const restored = await reopenAndWaitForToc('mobi', 'Chapter 2: MOBI End');
    assert.equal(restored.index, 1, 'MOBI restored to the second section');
    await waitForAnnotationCount(book.id, 1);
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'MOBI highlight was not restored after reopening',
    });
  });

  it('supports TOC, search, highlights and reading position for AZW3 (KF8)', async () => {
    await openFixture('sample.azw3');
    await waitForReady();
    await waitForText('LUME_AZW3_CH1_MARKER');

    for (const id of [
      'toc-toggle-button',
      'search-toggle-button',
      'annotations-toggle-button',
      'mode-toggle-button',
    ]) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), true, `${id} is shown for AZW3`);
    }

    const toc = await tocItems();
    assert.deepEqual(
      toc.map((item) => item.label),
      ['Chapter 1: AZW3 Start', 'Chapter 2: AZW3 End'],
    );
    await clickTocLabel('Chapter 2: AZW3 End');
    await waitForTocLabel('Chapter 2: AZW3 End');

    const results = await openSearchAndFind('Searchable AZW3 phrase');
    assert.ok(results.length >= 1, 'AZW3 search found a result');
    assert.match(await results[0].getText(), /Searchable AZW3 phrase/);
    await results[0].click();
    await browser.waitUntil(async () => (await results[0].getAttribute('aria-current')) === 'true', {
      timeout: 5000,
    });
    await closeSearch();
    await waitForTocLabel('Chapter 2: AZW3 End');

    const book = await findBook('sample.azw3');
    assert.ok(book, 'sample.azw3 is in the library');
    await createHighlight('Searchable AZW3 phrase', 'AZW3 highlight note');
    const annotations = await waitForAnnotationCount(book.id, 1);
    assert.equal(annotations[0].selectedText, 'Searchable AZW3 phrase');
    assert.match(annotations[0].anchor, /^epubcfi\(/, 'AZW3 highlight anchor is a CFI');
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'AZW3 highlight overlay was not drawn',
    });

    const saved = await waitForProgress(
      book.id,
      (progress) => typeof progress.cfi === 'string' && progress.cfi.length > 0,
    );
    assert.match(saved.cfi, /^epubcfi\(/);

    await reopenAndWaitForToc('azw3', 'Chapter 2: AZW3 End');
    await waitForAnnotationCount(book.id, 1);
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'AZW3 highlight was not restored after reopening',
    });
  });

  it('supports TOC, search, highlights and reading position for FB2', async () => {
    await openFixture('sample.fb2');
    await waitForReady();
    await waitForText('Lume FB2 Sample');

    for (const id of [
      'toc-toggle-button',
      'search-toggle-button',
      'annotations-toggle-button',
      'mode-toggle-button',
    ]) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), true, `${id} is shown for FB2`);
    }

    const toc = await tocItems();
    assert.deepEqual(
      toc.map((item) => item.label),
      ['Lume FB2 Sample', 'Chapter 1: FB2 Start', 'Chapter 2: FB2 End'],
    );
    await clickTocLabel('Chapter 2: FB2 End');
    await waitForText('LUME_FB2_CH2_MARKER');
    await waitForTocLabel('Chapter 2: FB2 End');

    const results = await openSearchAndFind('Searchable FB2 phrase');
    assert.ok(results.length >= 1, 'FB2 search found a result');
    assert.match(await results[0].getText(), /Searchable FB2 phrase/);
    await results[0].click();
    await browser.waitUntil(async () => (await results[0].getAttribute('aria-current')) === 'true', {
      timeout: 5000,
    });
    await closeSearch();

    const book = await findBook('sample.fb2');
    assert.ok(book, 'sample.fb2 is in the library');
    await createHighlight('Searchable FB2 phrase', 'FB2 highlight note');
    const annotations = await waitForAnnotationCount(book.id, 1);
    assert.equal(annotations[0].selectedText, 'Searchable FB2 phrase');
    assert.match(annotations[0].anchor, /^epubcfi\(/, 'FB2 highlight anchor is a CFI');
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'FB2 highlight overlay was not drawn',
    });

    const saved = await waitForProgress(
      book.id,
      (progress) => typeof progress.cfi === 'string' && progress.cfi.length > 0,
    );
    assert.match(saved.cfi, /^epubcfi\(/);

    const restored = await reopenAndWaitForToc('fb2', 'Chapter 2: FB2 End');
    assert.equal(restored.index, 2, 'FB2 restored to the second chapter section');
    await waitForAnnotationCount(book.id, 1);
    await browser.waitUntil(async () => (await overlayGroupCount()) >= 1, {
      timeout: 8000,
      timeoutMsg: 'FB2 highlight was not restored after reopening',
    });
  });
});
