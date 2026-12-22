import assert from 'node:assert/strict';
import {
  goToLibrary,
  invokeFromPage,
  openFixture,
  readerSnapshot,
  resetProgress,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function setLibrarySearch(query) {
  const input = await $('[data-testid="library-search-input"]');
  await input.waitForDisplayed({ timeout: 5000 });
  await input.click();
  await input.setValue(query);
}

async function waitForBookResults(minCount = 1) {
  await browser.waitUntil(
    async () => (await $$('[data-testid="library-search-book"]')).length >= minCount,
    { timeout: 8000, interval: 120, timeoutMsg: 'Timed out waiting for library book results' },
  );
  return $$('[data-testid="library-search-book"]');
}

async function waitForAnnotationResults(minCount = 1) {
  await browser.waitUntil(
    async () => (await $$('[data-testid="library-search-annotation"]')).length >= minCount,
    { timeout: 8000, interval: 120, timeoutMsg: 'Timed out waiting for library annotation results' },
  );
  return $$('[data-testid="library-search-annotation"]');
}

describe('Stage 6 library search', () => {
  it('finds a book by title, by author, and an annotation by note text and navigates', async () => {
    await resetProgress('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');

    const books = await invokeFromPage('list_books', {});
    const book = books.find((entry) => entry.filePath.replace(/\\/g, '/').endsWith('/sample-code.epub'));
    assert.ok(book, 'sample-code.epub is in the library');

    // Build a real CFI in chapter 3 so jumping to the annotation changes spine index.
    const cfi = await browser.execute(async () => {
      const view = document.querySelector('foliate-view');
      const section = view.book.sections[2];
      const doc = await section.createDocument();
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const index = (node.nodeValue ?? '').indexOf('LUME_CH3_MARKER');
        if (index >= 0) {
          const range = doc.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 'LUME_CH3_MARKER'.length);
          return view.getCFI(2, range);
        }
        node = walker.nextNode();
      }
      return null;
    });
    assert.match(cfi ?? '', /^epubcfi\(/, 'could build a CFI for chapter 3 marker');

    const noteText = 'zebra library search note';
    const annotation = {
      id: 'e2e-library-search-annotation',
      bookId: book.id,
      anchor: cfi,
      selectedText: 'LUME_CH3_MARKER',
      note: noteText,
      color: 'yellow',
      createdAt: new Date().toISOString(),
    };
    await invokeFromPage('create_annotation', { annotation });

    await goToLibrary();
    await $('[data-testid="library-grid"]').waitForDisplayed({ timeout: 10000 });

    // Search by title.
    await setLibrarySearch('Sample Code');
    let bookResults = await waitForBookResults(1);
    assert.equal(await bookResults[0].getAttribute('data-book-id'), book.id);
    assert.match(
      await bookResults[0].$('[data-testid="library-search-book-title"]').getText(),
      /Sample Code/,
    );
    assert.ok(await $('[data-testid="library-search-books-group"]').isExisting());

    // Clicking a book result navigates to the reader.
    await bookResults[0].click();
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-code.epub');

    // Search by author.
    await goToLibrary();
    await $('[data-testid="library-search-input"]').waitForDisplayed({ timeout: 10000 });
    await setLibrarySearch('Lume Fixtures');
    bookResults = await waitForBookResults(1);
    assert.equal(await bookResults[0].getAttribute('data-book-id'), book.id);
    assert.match(
      await bookResults[0].$('[data-testid="library-search-book-author"]').getText(),
      /Lume Fixtures/,
    );

    // Search an annotation by its note text.
    await setLibrarySearch('zebra');
    const annotationResults = await waitForAnnotationResults(1);
    assert.equal(
      await annotationResults[0].getAttribute('data-annotation-id'),
      annotation.id,
    );
    assert.match(
      await annotationResults[0].$('[data-testid="library-search-annotation-text"]').getText(),
      /LUME_CH3_MARKER/,
    );
    assert.match(
      await annotationResults[0].$('[data-testid="library-search-annotation-note"]').getText(),
      /zebra library search note/,
    );
    assert.ok(await $('[data-testid="library-search-annotations-group"]').isExisting());

    // Clicking the annotation result opens the book and jumps to chapter 3.
    await annotationResults[0].click();
    await waitForReady();
    await waitForText('LUME_CH3_MARKER');
    await browser.waitUntil(
      async () => (await readerSnapshot()).index === 2,
      { timeout: 10000, interval: 120, timeoutMsg: 'Annotation result did not jump to chapter 3' },
    );
    assert.equal((await readerSnapshot()).toastVisible, false);
  });
});
