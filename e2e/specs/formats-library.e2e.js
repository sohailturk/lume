import assert from 'node:assert/strict';
import {
  goToLibrary,
  invokeFromPage,
  openFixture,
  waitForFixedReady,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function cardsSnapshot() {
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[data-testid="library-book"]')).map((element) => ({
      id: element.getAttribute('data-book-id'),
      format: element.getAttribute('data-format'),
      missing: element.getAttribute('data-missing') === 'true',
      title: element.querySelector('[data-testid="book-title"]')?.textContent?.trim() ?? '',
      author: element.querySelector('[data-testid="book-author"]')?.textContent?.trim() ?? '',
      badge: element.querySelector('[data-testid="book-format-badge"]')?.textContent?.trim() ?? '',
      hasCover: !!element.querySelector('[data-testid="book-cover"]'),
    })),
  );
}

async function waitForCards(count, timeout = 30000) {
  let last = [];
  await browser.waitUntil(
    async () => {
      last = await cardsSnapshot();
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

describe('Stage 7 library metadata, covers, badges and search', () => {
  it('imports MOBI, AZW3, FB2, CBZ and TXT with metadata, covers, badges and searchable titles', async () => {
    await openFixture('sample.mobi');
    await waitForReady();
    await waitForText('LUME_MOBI_CH1_MARKER');

    await openFixture('sample.azw3');
    await waitForReady();
    await waitForText('LUME_AZW3_CH1_MARKER');

    await openFixture('sample.fb2');
    await waitForReady();
    await waitForText('Lume FB2 Sample');

    await openFixture('sample.cbz');
    await waitForFixedReady();

    await openFixture('sample.txt');
    await waitForMarkdownReady();

    await goToLibrary();
    const cards = await waitForCards(5);
    const expected = {
      mobi: { title: 'Lume MOBI Sample', author: 'MOBI Author', badge: 'MOBI', cover: true },
      azw3: { title: 'Lume AZW3 Sample', author: 'AZW3 Author', badge: 'AZW3', cover: true },
      fb2: { title: 'Lume FB2 Sample', author: 'FB2 Author', badge: 'FB2', cover: true },
      cbz: { title: 'sample', author: 'Unknown author', badge: 'CBZ', cover: true },
      txt: { title: 'Lume TXT Sample', author: 'Unknown author', badge: 'TXT', cover: false },
    };
    for (const [format, exp] of Object.entries(expected)) {
      const card = cards.find((entry) => entry.format === format);
      assert.ok(card, `library card for ${format}`);
      assert.equal(card.title, exp.title, `${format} title`);
      assert.equal(card.author, exp.author, `${format} author`);
      assert.equal(card.badge, exp.badge, `${format} badge`);
      assert.equal(card.hasCover, exp.cover, `${format} cover`);
      assert.equal(card.missing, false, `${format} file exists`);
    }

    // Extracted cover images are saved to app data and actually load in the UI.
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const covers = Array.from(document.querySelectorAll('[data-testid="book-cover"]'));
          return (
            covers.length === 4 &&
            covers.every((img) => img.complete && img.naturalWidth > 0)
          );
        }),
      { timeout: 15000, interval: 150, timeoutMsg: 'Book covers did not load in the library' },
    );

    const books = await invokeFromPage('list_books', {});
    for (const format of ['mobi', 'azw3', 'fb2', 'cbz']) {
      const book = books.find((entry) => entry.format === format);
      assert.ok(book?.coverPath, `${format} coverPath stored`);
      assert.match(book.coverPath, /cover-.*\.png$/, `${format} cover file is a PNG`);
    }
    const txtBook = books.find((entry) => entry.format === 'txt');
    assert.equal(txtBook.coverPath, null, 'TXT has no cover');

    // Library search finds every imported format by its title.
    const input = await $('[data-testid="library-search-input"]');
    for (const [format, exp] of Object.entries(expected)) {
      const book = books.find((entry) => entry.format === format);
      await input.click();
      await input.setValue(exp.title);
      await browser.waitUntil(
        async () => {
          const results = await $$('[data-testid="library-search-book"]');
          for (const result of results) {
            if ((await result.getAttribute('data-book-id')) === book.id) return true;
          }
          return false;
        },
        { timeout: 8000, interval: 120, timeoutMsg: `Library search did not find ${format} book` },
      );
    }

    // Search by author works for MOBI/AZW3/FB2 metadata too.
    const mobiBook = books.find((entry) => entry.format === 'mobi');
    await input.setValue('MOBI Author');
    await browser.waitUntil(
      async () => {
        const results = await $$('[data-testid="library-search-book"]');
        for (const result of results) {
          if ((await result.getAttribute('data-book-id')) === mobiBook.id) return true;
        }
        return false;
      },
      { timeout: 8000, interval: 120, timeoutMsg: 'Library search did not find MOBI by author' },
    );
  });
});
