import assert from 'node:assert/strict';
import {
  goToLibrary,
  invokeFromPage,
  openFixture,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

async function findBook(fileName) {
  const books = await invokeFromPage('list_books', {});
  return books.find((book) => book.filePath.endsWith(fileName)) ?? null;
}

async function listAnnotations(bookId) {
  return invokeFromPage('list_annotations', { bookId });
}

async function waitForToolbar() {
  const toolbar = await $('[data-testid="highlight-toolbar"]');
  await toolbar.waitForDisplayed({ timeout: 5000 });
  return toolbar;
}

async function clearAnnotations(bookId) {
  const existing = await listAnnotations(bookId);
  for (const annotation of existing) {
    await invokeFromPage('delete_annotation', { id: annotation.id });
  }
}

async function waitForAnnotationCount(bookId, count, timeout = 8000) {
  let annotations = [];
  await browser.waitUntil(
    async () => {
      annotations = await listAnnotations(bookId);
      return annotations.length === count;
    },
    {
      timeout,
      interval: 120,
      timeoutMsg: `Timed out waiting for ${count} annotation(s); got ${JSON.stringify(annotations)}`,
    },
  );
  return annotations;
}

async function openCard(format) {
  await browser.execute((wanted) => {
    const card = Array.from(document.querySelectorAll('[data-testid="library-book"]')).find(
      (element) => element.getAttribute('data-format') === wanted,
    );
    if (!card) throw new Error(`No library card with format ${wanted}`);
    card.click();
  }, format);
}

async function selectEpubText(needle) {
  const result = await browser.execute((text) => {
    const view = document.querySelector('foliate-view');
    const content = view?.renderer?.getContents?.()?.[0];
    const doc = content?.doc;
    if (!doc) return { ok: false, reason: 'no document' };
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue ?? '';
      const index = value.indexOf(text);
      if (index >= 0) {
        const range = doc.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + text.length);
        const selection = doc.defaultView.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        doc.dispatchEvent(new Event('selectionchange'));
        doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return { ok: true, selected: range.toString() };
      }
      node = walker.nextNode();
    }
    return { ok: false, reason: 'text not found' };
  }, needle);
  assert.equal(result.ok, true, `Could not select EPUB text: ${JSON.stringify(result)}`);
  return result.selected;
}

async function selectMarkdownText(needle) {
  const result = await browser.execute((text) => {
    const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
    const article = root?.querySelector('[data-testid="markdown-content"]');
    if (!root || !article) return { ok: false, reason: 'no markdown shadow root' };
    const doc = article.ownerDocument;
    const walker = doc.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue ?? '';
      const index = value.indexOf(text);
      if (index >= 0) {
        const range = doc.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + text.length);
        const shadowSelection = root.getSelection?.();
        const selection = shadowSelection ?? window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
        return { ok: true, selected: range.toString() };
      }
      node = walker.nextNode();
    }
    return { ok: false, reason: 'text not found' };
  }, needle);
  assert.equal(result.ok, true, `Could not select Markdown text: ${JSON.stringify(result)}`);
  return result.selected;
}

async function epubHighlightSnapshot(marker) {
  return browser.execute((needle) => {
    const view = document.querySelector('foliate-view');
    const content = view?.renderer?.getContents?.()?.[0];
    const overlayer = content?.overlayer ?? null;
    const svg = overlayer?.element ?? null;
    const groups = svg ? Array.from(svg.querySelectorAll('g')) : [];
    return {
      index: content?.index ?? null,
      text: content?.doc?.body?.innerText ?? '',
      groupCount: groups.length,
      fills: groups.map((group) => group.getAttribute('fill')),
      rectCounts: groups.map((group) => group.querySelectorAll('rect').length),
      hasMarker: (content?.doc?.body?.innerText ?? '').includes(needle),
    };
  }, marker);
}

async function markdownHighlightSnapshot() {
  return browser.execute(() => {
    const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
    const article = root?.querySelector('[data-testid="markdown-content"]');
    const marks = article
      ? Array.from(article.querySelectorAll('mark.lume-annotation-mark'))
      : [];
    const status = document.querySelector('[data-testid="annotation-resolution-map"]');
    return {
      marks: marks.map((mark) => ({
        id: mark.getAttribute('data-annotation-id'),
        color: mark.getAttribute('data-annotation-color'),
        text: mark.textContent ?? '',
      })),
      resolved: status ? JSON.parse(status.getAttribute('data-resolved') ?? '{}') : {},
      toastVisible: !!document.querySelector('[data-testid="error-toast"]'),
    };
  });
}

describe('Highlights: creation, rendering and persistence', () => {
  it('creates an EPUB highlight with a note, renders it, and keeps it after reopening', async () => {
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const book = await findBook('sample-code.epub');
    assert.ok(book, 'EPUB is in the library');
    await clearAnnotations(book.id);

    const selected = await selectEpubText('LUME_CH1_MARKER');
    assert.equal(selected, 'LUME_CH1_MARKER');
    await waitForToolbar();

    await $('[data-testid="highlight-note-input"]').setValue('Important EPUB note');
    await $('[data-testid="highlight-color-green"]').click();

    const annotations = await waitForAnnotationCount(book.id, 1);
    const annotation = annotations[0];
    assert.equal(annotation.bookId, book.id);
    assert.equal(annotation.selectedText, 'LUME_CH1_MARKER');
    assert.equal(annotation.note, 'Important EPUB note');
    assert.equal(annotation.color, 'green');
    assert.match(annotation.anchor, /^epubcfi\(/, 'EPUB anchor is a CFI');
    assert.ok(annotation.createdAt);

    await browser.waitUntil(
      async () => {
        const snap = await epubHighlightSnapshot('LUME_CH1_MARKER');
        return snap.groupCount === 1 && snap.fills[0] === '#4ade80';
      },
      {
        timeout: 8000,
        interval: 120,
        timeoutMsg: 'EPUB highlight was not rendered in the overlay',
      },
    );
    const before = await epubHighlightSnapshot('LUME_CH1_MARKER');
    assert.ok(before.rectCounts[0] >= 1, 'highlight overlay has at least one rect');
    assert.equal(await $('[data-testid="highlight-toolbar"]').isExisting(), false);

    // Return to the library and reopen the same book: the highlight is redrawn
    // from SQLite at the saved CFI with its note and color intact.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCard('epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await browser.waitUntil(
      async () => {
        const snap = await epubHighlightSnapshot('LUME_CH1_MARKER');
        return snap.groupCount === 1 && snap.fills[0] === '#4ade80' && snap.rectCounts[0] >= 1;
      },
      {
        timeout: 10000,
        interval: 150,
        timeoutMsg: 'EPUB highlight was not restored after reopening',
      },
    );
    const persisted = await listAnnotations(book.id);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].note, 'Important EPUB note');
    assert.equal(persisted[0].color, 'green');
    assert.equal(persisted[0].anchor, annotation.anchor);
  });

  it('creates a Markdown highlight with a note, renders a range mark, and keeps it after reopening', async () => {
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    const book = await findBook('sample-technical.md');
    assert.ok(book, 'Markdown book is in the library');
    await clearAnnotations(book.id);

    const needle = 'This fixture exercises the Markdown pipeline';
    const selected = await selectMarkdownText(needle);
    assert.equal(selected, needle);
    await waitForToolbar();

    await $('[data-testid="highlight-note-input"]').setValue('Markdown highlight note');
    await $('[data-testid="highlight-color-blue"]').click();

    const annotations = await waitForAnnotationCount(book.id, 1);
    const annotation = annotations[0];
    assert.equal(annotation.bookId, book.id);
    assert.equal(annotation.selectedText, needle);
    assert.equal(annotation.note, 'Markdown highlight note');
    assert.equal(annotation.color, 'blue');
    const anchor = JSON.parse(annotation.anchor);
    assert.equal(anchor.exact, needle);
    assert.equal(typeof anchor.prefix, 'string');
    assert.equal(typeof anchor.suffix, 'string');
    assert.ok(anchor.exact.length > 0);

    await browser.waitUntil(
      async () => {
        const snap = await markdownHighlightSnapshot();
        return (
          snap.marks.length === 1 &&
          snap.marks[0].color === 'blue' &&
          snap.marks[0].text === needle &&
          snap.marks[0].id === annotation.id &&
          snap.resolved[annotation.id] === true
        );
      },
      {
        timeout: 8000,
        interval: 120,
        timeoutMsg: 'Markdown highlight mark was not rendered',
      },
    );
    assert.equal((await markdownHighlightSnapshot()).toastVisible, false);

    // Reopen from the library: the Shadow DOM range mark is rebuilt from the
    // stored text-quote anchor.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCard('md');
    await waitForMarkdownReady();
    await browser.waitUntil(
      async () => {
        const snap = await markdownHighlightSnapshot();
        return (
          snap.marks.length === 1 &&
          snap.marks[0].color === 'blue' &&
          snap.marks[0].text === needle &&
          snap.resolved[annotation.id] === true
        );
      },
      {
        timeout: 10000,
        interval: 150,
        timeoutMsg: 'Markdown highlight mark was not restored after reopening',
      },
    );
    const persisted = await listAnnotations(book.id);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].note, 'Markdown highlight note');
    assert.equal(persisted[0].color, 'blue');
    assert.equal(persisted[0].anchor, annotation.anchor);
  });

  it('skips an unresolvable Markdown anchor without crashing', async () => {
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    const book = await findBook('sample-technical.md');
    assert.ok(book, 'Markdown book is in the library');
    await clearAnnotations(book.id);

    const stale = {
      id: 'stale-anchor-annotation',
      bookId: book.id,
      anchor: JSON.stringify({
        exact: 'text that was edited away',
        prefix: 'nonexistent prefix ',
        suffix: ' nonexistent suffix',
      }),
      selectedText: 'text that was edited away',
      note: 'still kept',
      color: 'pink',
      createdAt: new Date().toISOString(),
    };
    await invokeFromPage('create_annotation', { annotation: stale });

    // Reload the book so the stale annotation is rendered from storage.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await openCard('md');
    await waitForMarkdownReady();

    await browser.waitUntil(
      async () => {
        const snap = await markdownHighlightSnapshot();
        return snap.resolved[stale.id] === false && snap.marks.length === 0;
      },
      {
        timeout: 8000,
        interval: 120,
        timeoutMsg: 'Stale Markdown anchor was not reported as unresolved',
      },
    );
    const snap = await markdownHighlightSnapshot();
    assert.equal(snap.toastVisible, false, 'no error toast for unresolved anchor');
    const stored = await listAnnotations(book.id);
    assert.equal(stored.length, 1, 'stale annotation remains stored');
    assert.equal(stored[0].note, 'still kept');
  });
});
