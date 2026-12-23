import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  fixturePath,
  goToLibrary,
  invokeFromPage,
  openFilePath,
  openFixture,
  storedPreference,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function cards() {
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[data-testid="library-book"]')).map((element) => ({
      id: element.getAttribute('data-book-id'),
      format: element.getAttribute('data-format'),
      missing: element.getAttribute('data-missing') === 'true',
      title: element.querySelector('[data-testid="book-title"]')?.textContent?.trim() ?? '',
      author: element.querySelector('[data-testid="book-author"]')?.textContent?.trim() ?? '',
      badge: element.querySelector('[data-testid="book-format-badge"]')?.textContent?.trim() ?? '',
      hasCover: !!element.querySelector('[data-testid="book-cover"]'),
      missingText: element.querySelector('[data-testid="book-missing"]')?.textContent?.trim() ?? '',
      hasLocateButton: !!element.querySelector('[data-testid="locate-file-button"]'),
      progress: element.querySelector('[data-testid="book-progress-bar"]')?.getAttribute('aria-valuenow'),
    })),
  );
}

async function waitForCards(count, timeout = 20000) {
  let last = [];
  await browser.waitUntil(
    async () => {
      last = await cards();
      return last.length === count;
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `Timed out waiting for ${count} library cards; last: ${JSON.stringify(last)}`,
    },
  );
  return last;
}

async function findBookByPath(filePath) {
  const books = await invokeFromPage('list_books', {});
  return books.find((book) => book.filePath === filePath) ?? null;
}

describe('Library and SQLite persistence', () => {
  it('imports EPUB and Markdown fixtures into the library with correct metadata and badges', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await goToLibrary();
    await waitForCards(1);

    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    await goToLibrary();
    const list = await waitForCards(2);

    const epub = list.find((card) => card.format === 'epub');
    const md = list.find((card) => card.format === 'md');
    assert.ok(epub, 'EPUB card present');
    assert.ok(md, 'Markdown card present');
    assert.equal(epub.title, 'Sample Code');
    assert.equal(epub.author, 'Lume Fixtures');
    assert.equal(epub.badge, 'EPUB');
    assert.equal(md.title, 'Lume Technical Sample');
    assert.equal(md.badge, 'MD');
    assert.equal(md.hasCover, false, 'Markdown books have no cover');

    // Dependency-free restart: the library is read back from SQLite.
    await browser.refresh();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 30000 });
    const restored = await waitForCards(2);
    assert.deepEqual(
      restored.map((card) => card.title).sort(),
      ['Lume Technical Sample', 'Sample Code'],
    );

    // Clicking a library card opens the reader for that book.
    await browser.execute(() => {
      const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find(
        (element) => element.getAttribute('data-format') === 'epub',
      );
      card.click();
    });
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    assert.equal(await $('[data-testid="book-name"]').getText(), 'sample-code.epub');
  });

  it('deletes a book from the library and removes its progress', async () => {
    await $('[data-testid="library-button"]').click();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    const before = await waitForCards(2);
    const md = before.find((card) => card.format === 'md');
    assert.ok(md, 'Markdown card present before delete');

    // Give it progress so the cascade has something to remove.
    await invokeFromPage('save_progress', {
      progress: {
        bookId: md.id,
        cfi: null,
        anchor: 'lume-technical-sample',
        offset: 0,
        quote: null,
        scrollPercent: 0.5,
        updatedAt: new Date().toISOString(),
      },
    });

    await $(`[data-testid="library-book"][data-book-id="${md.id}"] [data-testid="book-delete-button"]`).click();
    await waitForCards(1);
    const progress = await invokeFromPage('get_progress', { bookId: md.id });
    assert.equal(progress, null, 'progress row is removed with the book');
    const books = await invokeFromPage('list_books', {});
    assert.equal(books.some((book) => book.id === md.id), false, 'book row is deleted');
    assert.equal(await storedPreference('migration.localStorage.done'), true);
  });

  it('shows a "File not found" state for a moved book and recovers after updating its path', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'lume-moved-'));
    const original = path.join(tempDir, 'moved-book.epub');
    const renamed = path.join(tempDir, 'moved-book-new-name.epub');
    copyFileSync(fixturePath('sample-code.epub'), original);

    try {
      await openFilePath(original);
      await waitForReady();
      await waitForText('LUME_CH1_MARKER');
      await goToLibrary();
      await waitForCards(2);
      const book = await findBookByPath(original);
      assert.ok(book, 'imported copy is in the library');

      renameSync(original, renamed);
      await browser.refresh();
      await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 30000 });
      await waitForCards(2);

      await browser.waitUntil(
        async () => {
          const card = (await cards()).find((entry) => entry.id === book.id);
          return card && card.missing === true;
        },
        { timeout: 10000, timeoutMsg: 'Moved book did not show the missing-file state' },
      );
      const missingCard = (await cards()).find((entry) => entry.id === book.id);
      assert.match(missingCard.missingText, /File not found/);
      assert.equal(missingCard.hasLocateButton, true, 'Locate file button is shown');
      // Clicking a missing card must not navigate into a broken reader, and
      // the failure is surfaced as a toast on the Library view.
      await $(`[data-testid="library-book"][data-book-id="${book.id}"]`).click();
      assert.equal(await $('[data-testid="library-view"]').isDisplayed(), true);
      assert.equal(await $('[data-testid="reader-viewport"]').isExisting(), false);
      const toast = await $('[data-testid="error-toast"]');
      await toast.waitForDisplayed({ timeout: 5000 });
      assert.match(await toast.getText(), /File not found/);
      await $('[data-testid="error-toast-dismiss"]').click();
      await browser.waitUntil(
        async () => !(await $('[data-testid="error-toast"]').isExisting()),
        { timeout: 5000, timeoutMsg: 'Library error toast did not dismiss' },
      );

      // "Locate file…" opens the native dialog (not automatable); after the
      // picker returns a path, the store calls update_book_path. Verify that
      // command and the resulting library state here (the store action itself
      // is unit-tested with an injected picker).
      const updated = await invokeFromPage('update_book_path', {
        id: book.id,
        filePath: renamed,
      });
      assert.equal(updated.filePath, renamed);
      assert.equal(updated.exists, true);

      await browser.refresh();
      await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 30000 });
      await waitForCards(2);
      const recovered = (await cards()).find((entry) => entry.id === book.id);
      assert.equal(recovered.missing, false, 'missing state clears after locating the file');

      // The located book opens again.
      await $(`[data-testid="library-book"][data-book-id="${book.id}"]`).click();
      await waitForReady();
      await waitForText('LUME_CH1_MARKER');
    } finally {
      const book = await findBookByPath(renamed);
      if (book) await invokeFromPage('delete_book', { id: book.id });
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
