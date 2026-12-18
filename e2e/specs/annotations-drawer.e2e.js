import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  goToLibrary,
  invokeFromPage,
  openFixture,
  waitForMarkdownReady,
  waitForReady,
  waitForText,
} from '../helpers.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const exportDir = path.join(rootDir, '.e2e-tools');

async function findBook(fileName) {
  const books = await invokeFromPage('list_books', {});
  return books.find((book) => book.filePath.endsWith(fileName)) ?? null;
}

async function listAnnotations(bookId) {
  return invokeFromPage('list_annotations', { bookId });
}

async function clearAnnotations(bookId) {
  const existing = await listAnnotations(bookId);
  for (const annotation of existing) {
    await invokeFromPage('delete_annotation', { id: annotation.id });
  }
}

/** Clears stored annotations before opening the fixture so the reader loads clean state. */
async function resetBeforeOpen(fileName) {
  const existing = await findBook(fileName);
  if (existing) await clearAnnotations(existing.id);
}

async function waitForToolbar() {
  const toolbar = await $('[data-testid="highlight-toolbar"]');
  await toolbar.waitForDisplayed({ timeout: 5000 });
  return toolbar;
}

async function waitForAnnotationCount(bookId, count, timeout = 8000) {
  let annotations = [];
  await browser.waitUntil(
    async () => {
      annotations = await listAnnotations(bookId);
      return annotations.length === count;
    },
    { timeout, interval: 120, timeoutMsg: `Timed out waiting for ${count} annotation(s)` },
  );
  return annotations;
}

async function waitForAnnotation(bookId, predicate, timeout = 8000) {
  let found = null;
  await browser.waitUntil(
    async () => {
      const annotations = await listAnnotations(bookId);
      found = annotations.find(predicate) ?? null;
      return found !== null;
    },
    { timeout, interval: 120, timeoutMsg: 'Timed out waiting for annotation update' },
  );
  return found;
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

async function epubTocJump(marker, selectorSuffix) {
  await $('[data-testid="toc-toggle-button"]').click();
  await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
  await $(`[data-testid="toc-item"][data-toc-href$="${selectorSuffix}"]`).click();
  await waitForText(marker);
}

async function markdownTocJump(href, expectedHeadingId) {
  await $('[data-testid="toc-toggle-button"]').click();
  await $('[data-testid="toc-drawer"]').waitForDisplayed({ timeout: 5000 });
  await $(`[data-testid="toc-item"][data-toc-href="${href}"]`).click();
  await browser.waitUntil(
    async () => {
      const visible = await browser.execute((id) => {
        const root = document.querySelector('[data-testid="markdown-surface"]')?.shadowRoot;
        const scroller = root?.querySelector('[data-testid="markdown-scroller"]');
        const heading = root?.querySelector(`#${id}`);
        if (!scroller || !heading) return false;
        const scrollerRect = scroller.getBoundingClientRect();
        const rect = heading.getBoundingClientRect();
        return rect.top >= scrollerRect.top - 2 && rect.top < scrollerRect.bottom - 10;
      }, expectedHeadingId);
      return visible;
    },
    { timeout: 6000, interval: 120, timeoutMsg: `Heading ${expectedHeadingId} did not scroll into view` },
  );
}

async function ensureScrollMode() {
  const button = await $('[data-testid="mode-toggle-button"]');
  if ((await button.getAttribute('data-mode')) !== 'scroll') {
    await button.click();
    await browser.waitUntil(
      async () => (await button.getAttribute('data-mode')) === 'scroll',
      { timeout: 5000, timeoutMsg: 'Could not switch Markdown to scrolled mode' },
    );
  }
}

async function drawerItemIds() {
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[data-testid="annotation-item"]')).map(
      (element) => element.getAttribute('data-annotation-id'),
    ),
  );
}

async function drawerItemSelector(id) {
  return `[data-testid="annotation-item"][data-annotation-id="${id}"]`;
}

async function injectSavePath(targetPath) {
  const result = await browser.execute((p) => {
    if (!window.__LUME_E2E__?.setNextSavePath) return false;
    window.__LUME_E2E__.setNextSavePath(p);
    return true;
  }, targetPath);
  assert.equal(result, true, 'E2E save-path bridge is installed');
}

async function waitForExportFile(targetPath) {
  await browser.waitUntil(
    async () => (await $('[data-testid="export-status"]').isExisting()) && fs.existsSync(targetPath),
    { timeout: 8000, interval: 120, timeoutMsg: `Export file was not written: ${targetPath}` },
  );
  return fs.readFileSync(targetPath, 'utf8');
}

describe('Annotations drawer, export and cascades', () => {
  it('lists annotations, edits notes, changes colors, jumps and deletes in the EPUB drawer', async () => {
    await resetBeforeOpen('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const book = await findBook('sample-code.epub');
    assert.ok(book);

    // Create the chapter 2 highlight first, then the chapter 1 highlight, so
    // the drawer/export ordering can be checked against document order.
    await epubTocJump('LUME_CH2_MARKER', 'ch2.xhtml');
    await selectEpubText('LUME_CH2_MARKER');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Chapter two note');
    await $('[data-testid="highlight-color-blue"]').click();
    await waitForAnnotationCount(book.id, 1);

    await epubTocJump('LUME_CH1_MARKER', 'ch1.xhtml');
    await selectEpubText('LUME_CH1_MARKER');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Chapter one note');
    await $('[data-testid="highlight-color-yellow"]').click();
    let annotations = await waitForAnnotationCount(book.id, 2);
    const ch1 = annotations.find((entry) => entry.selectedText === 'LUME_CH1_MARKER');
    const ch2 = annotations.find((entry) => entry.selectedText === 'LUME_CH2_MARKER');
    assert.ok(ch1 && ch2);
    assert.ok(ch1.createdAt);

    // Open the right-side annotations drawer.
    await $('[data-testid="annotations-toggle-button"]').click();
    await $('[data-testid="annotations-drawer"]').waitForDisplayed({ timeout: 5000 });
    assert.equal(await $('[data-testid="annotations-toggle-button"]').getAttribute('aria-expanded'), 'true');
    // The drawer lists annotations in creation order (chapter 2 was created first).
    assert.deepEqual(await drawerItemIds(), [ch2.id, ch1.id]);

    const ch1Selector = await drawerItemSelector(ch1.id);
    const ch2Selector = await drawerItemSelector(ch2.id);
    assert.equal(
      (await $(`${ch1Selector} [data-testid="annotation-selected-text"]`).getText()).trim(),
      'LUME_CH1_MARKER',
    );
    assert.equal(
      await $(`${ch1Selector} [data-testid="annotation-note-input"]`).getValue(),
      'Chapter one note',
    );
    assert.equal(
      await $(`${ch1Selector} [data-testid="annotation-timestamp"]`).getAttribute('datetime'),
      ch1.createdAt,
    );
    assert.equal(await $(ch1Selector).getAttribute('data-annotation-color'), 'yellow');
    assert.equal(await $(`${ch1Selector} [data-testid="annotation-unavailable"]`).isExisting(), false);

    // Edit the note inline.
    const noteInput = await $(`${ch1Selector} [data-testid="annotation-note-input"]`);
    await noteInput.setValue('Edited chapter one note');
    await $(`${ch1Selector} [data-testid="annotation-save-note"]`).click();
    const edited = await waitForAnnotation(
      book.id,
      (entry) => entry.id === ch1.id && entry.note === 'Edited chapter one note',
    );
    assert.equal(edited.color, 'yellow');
    await browser.waitUntil(
      async () =>
        (await $(`${ch1Selector} [data-testid="annotation-save-note"]`).getAttribute('disabled')) !== null,
      { timeout: 5000, timeoutMsg: 'Save note button did not return to disabled after saving' },
    );

    // Change color from the drawer; the EPUB overlay is redrawn with the new color.
    await $(`${ch1Selector} [data-testid="annotation-color-pink"]`).click();
    const recolored = await waitForAnnotation(
      book.id,
      (entry) => entry.id === ch1.id && entry.color === 'pink',
    );
    assert.equal(recolored.note, 'Edited chapter one note');
    await browser.waitUntil(
      async () => {
        const fills = await browser.execute(() => {
          const view = document.querySelector('foliate-view');
          const content = view?.renderer?.getContents?.()?.[0];
          const groups = content?.overlayer?.element
            ? Array.from(content.overlayer.element.querySelectorAll('g'))
            : [];
          return groups.map((group) => group.getAttribute('fill'));
        });
        return fills.includes('#f472b6');
      },
      { timeout: 8000, interval: 150, timeoutMsg: 'EPUB overlay did not pick up the new color' },
    );
    assert.equal(await $(ch1Selector).getAttribute('data-annotation-color'), 'pink');

    // Jump from the drawer: currently on chapter 1; jump to chapter 2 then back.
    await $(`${ch2Selector} [data-testid="annotation-jump-button"]`).click();
    await waitForText('LUME_CH2_MARKER');
    await browser.waitUntil(
      async () => {
        const snap = await browser.execute(() => {
          const view = document.querySelector('foliate-view');
          const content = view?.renderer?.getContents?.()?.[0];
          return content?.doc?.body?.innerText ?? '';
        });
        return snap.includes('LUME_CH2_MARKER') && !snap.includes('LUME_CH1_MARKER');
      },
      { timeout: 8000, timeoutMsg: 'Jump to the chapter 2 highlight did not navigate' },
    );
    await $(`${ch1Selector} [data-testid="annotation-jump-button"]`).click();
    await waitForText('LUME_CH1_MARKER');
    await browser.waitUntil(
      async () => {
        const snap = await browser.execute(() => {
          const view = document.querySelector('foliate-view');
          const content = view?.renderer?.getContents?.()?.[0];
          return content?.doc?.body?.innerText ?? '';
        });
        return snap.includes('LUME_CH1_MARKER') && !snap.includes('LUME_CH2_MARKER');
      },
      { timeout: 8000, timeoutMsg: 'Jump to the chapter 1 highlight did not navigate' },
    );

    // Delete the chapter 2 annotation from the drawer.
    await $(`${ch2Selector} [data-testid="annotation-delete-button"]`).click();
    await browser.waitUntil(
      async () => (await drawerItemIds()).length === 1,
      { timeout: 5000, timeoutMsg: 'Drawer did not remove the deleted annotation' },
    );
    assert.deepEqual(await drawerItemIds(), [ch1.id]);
    const remaining = await listAnnotations(book.id);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].note, 'Edited chapter one note');

    // Close and reopen the book: the edited note and new color persist in the drawer.
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await $('[data-testid="library-book"][data-format="epub"]').click();
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    await $('[data-testid="annotations-toggle-button"]').click();
    await $('[data-testid="annotations-drawer"]').waitForDisplayed({ timeout: 5000 });
    assert.equal(
      await $(`${ch1Selector} [data-testid="annotation-note-input"]`).getValue(),
      'Edited chapter one note',
    );
    assert.equal(await $(ch1Selector).getAttribute('data-annotation-color'), 'pink');
  });

  it('exports EPUB highlights grouped by chapter in document order', async () => {
    await resetBeforeOpen('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const book = await findBook('sample-code.epub');
    assert.ok(book);

    // Create chapter 2 before chapter 1 to verify export document ordering.
    await epubTocJump('LUME_CH2_MARKER', 'ch2.xhtml');
    await selectEpubText('LUME_CH2_MARKER');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Long line export note');
    await $('[data-testid="highlight-color-blue"]').click();
    await waitForAnnotationCount(book.id, 1);

    await epubTocJump('LUME_CH1_MARKER', 'ch1.xhtml');
    await selectEpubText('LUME_CH1_MARKER');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Intro export note');
    await $('[data-testid="highlight-color-yellow"]').click();
    await waitForAnnotationCount(book.id, 2);

    const target = path.join(exportDir, 'export-epub.md');
    fs.rmSync(target, { force: true });
    await injectSavePath(target);
    await $('[data-testid="export-annotations-button"]').click();
    const content = await waitForExportFile(target);
    assert.equal(
      content,
      [
        '# Highlights — Sample Code',
        '_by Lume Fixtures_',
        '',
        '## Getting Started',
        '> LUME_CH1_MARKER',
        '',
        'Intro export note',
        '',
        '---',
        '',
        '## Long Code Lines',
        '> LUME_CH2_MARKER',
        '',
        'Long line export note',
        '',
        '---',
        '',
      ].join('\n'),
    );
    await browser.waitUntil(
      async () => (await $('[data-testid="export-status"]').getText()).includes('export-epub.md'),
      { timeout: 5000, timeoutMsg: 'Export status was not shown' },
    );
    fs.rmSync(target, { force: true });
  });

  it('lists and jumps Markdown annotations, exports grouped by heading, and hints unresolved anchors', async () => {
    await resetBeforeOpen('sample-technical.md');
    await openFixture('sample-technical.md');
    await waitForMarkdownReady();
    const book = await findBook('sample-technical.md');
    assert.ok(book);
    await ensureScrollMode();

    // Python highlight first, then the document intro highlight.
    await markdownTocJump('#python-example', 'python-example');
    await selectMarkdownText('A deliberately long line follows');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Python export note');
    await $('[data-testid="highlight-color-green"]').click();
    await waitForAnnotationCount(book.id, 1);

    await markdownTocJump('#lume-technical-sample', 'lume-technical-sample');
    await selectMarkdownText('This fixture exercises the Markdown pipeline');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Intro Markdown note');
    await $('[data-testid="highlight-color-blue"]').click();
    const annotations = await waitForAnnotationCount(book.id, 2);
    const intro = annotations.find(
      (entry) => entry.selectedText === 'This fixture exercises the Markdown pipeline',
    );
    const python = annotations.find(
      (entry) => entry.selectedText === 'A deliberately long line follows',
    );
    assert.ok(intro && python);

    // Open drawer and edit the Markdown note inline.
    await $('[data-testid="annotations-toggle-button"]').click();
    await $('[data-testid="annotations-drawer"]').waitForDisplayed({ timeout: 5000 });
    assert.deepEqual(await drawerItemIds(), [python.id, intro.id]);
    const introSelector = await drawerItemSelector(intro.id);
    await $(`${introSelector} [data-testid="annotation-note-input"]`).setValue('Edited Markdown note');
    await $(`${introSelector} [data-testid="annotation-save-note"]`).click();
    await waitForAnnotation(
      book.id,
      (entry) => entry.id === intro.id && entry.note === 'Edited Markdown note',
    );

    // Jump from the drawer to the Python highlight and back to the intro.
    await markdownTocJump('#rust-example', 'rust-example');
    const beforeJump = await browser.execute(() => {
      const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
      return root.querySelector('[data-testid="markdown-scroller"]').scrollTop;
    });
    assert.ok(beforeJump > 100, 'expected to be scrolled down before jumping');
    await $(`${introSelector} [data-testid="annotation-jump-button"]`).click();
    await browser.waitUntil(
      async () => {
        const snap = await browser.execute((id) => {
          const root = document.querySelector('[data-testid="markdown-surface"]').shadowRoot;
          const scroller = root.querySelector('[data-testid="markdown-scroller"]');
          const mark = root.querySelector(`mark.lume-annotation-mark[data-annotation-id="${id}"]`);
          if (!mark) return { active: false, visible: false, scrollTop: scroller.scrollTop };
          const scrollerRect = scroller.getBoundingClientRect();
          const rect = mark.getBoundingClientRect();
          return {
            active: mark.getAttribute('data-annotation-active') === 'true',
            visible: rect.bottom > scrollerRect.top && rect.top < scrollerRect.bottom,
            scrollTop: scroller.scrollTop,
          };
        }, intro.id);
        return snap.active && snap.visible && snap.scrollTop < beforeJump;
      },
      { timeout: 6000, interval: 120, timeoutMsg: 'Jump to Markdown highlight did not scroll to the mark' },
    );

    // Export grouped by heading in document order.
    const target = path.join(exportDir, 'export-markdown.md');
    fs.rmSync(target, { force: true });
    await injectSavePath(target);
    await $('[data-testid="export-annotations-button"]').click();
    const content = await waitForExportFile(target);
    assert.equal(
      content,
      [
        '# Highlights — Lume Technical Sample',
        '',
        '## Lume Technical Sample',
        '> This fixture exercises the Markdown pipeline',
        '',
        'Edited Markdown note',
        '',
        '---',
        '',
        '## Python Example',
        '> A deliberately long line follows',
        '',
        'Python export note',
        '',
        '---',
        '',
      ].join('\n'),
    );
    fs.rmSync(target, { force: true });

    // A stale anchor stays in the drawer with a "Location unavailable" hint.
    const stale = {
      id: 'stale-drawer-annotation',
      bookId: book.id,
      anchor: JSON.stringify({
        exact: 'text that was edited away',
        prefix: 'nonexistent prefix ',
        suffix: ' nonexistent suffix',
      }),
      selectedText: 'text that was edited away',
      note: 'Stale note remains',
      color: 'pink',
      createdAt: new Date().toISOString(),
    };
    await invokeFromPage('create_annotation', { annotation: stale });
    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    await $('[data-testid="library-book"][data-format="md"]').click();
    await waitForMarkdownReady();
    await $('[data-testid="annotations-toggle-button"]').click();
    await $('[data-testid="annotations-drawer"]').waitForDisplayed({ timeout: 5000 });
    const staleSelector = await drawerItemSelector(stale.id);
    const hint = await $(`${staleSelector} [data-testid="annotation-unavailable"]`);
    await hint.waitForDisplayed({ timeout: 5000 });
    assert.match(await hint.getText(), /Location unavailable/i);
    assert.equal(
      await $(`${staleSelector} [data-testid="annotation-jump-button"]`).getAttribute('disabled'),
      'true',
    );
    assert.equal(await $(`${staleSelector} [data-testid="annotation-note-input"]`).getValue(), 'Stale note remains');
    assert.equal(await $('[data-testid="error-toast"]').isExisting(), false);

    // Deleting the stale annotation from the drawer works too.
    await $(`${staleSelector} [data-testid="annotation-delete-button"]`).click();
    await browser.waitUntil(
      async () => !(await listAnnotations(book.id)).some((entry) => entry.id === stale.id),
      { timeout: 5000, timeoutMsg: 'Stale annotation was not deleted' },
    );
  });

  it('deletes annotations when their book is deleted from the library', async () => {
    await resetBeforeOpen('sample-code.epub');
    await openFixture('sample-code.epub');
    await waitForReady();
    await waitForText('LUME_CH1_MARKER');
    const book = await findBook('sample-code.epub');
    assert.ok(book);
    await selectEpubText('LUME_CH1_MARKER');
    await waitForToolbar();
    await $('[data-testid="highlight-note-input"]').setValue('Cascade note');
    await $('[data-testid="highlight-color-pink"]').click();
    await waitForAnnotationCount(book.id, 1);

    await goToLibrary();
    await $('[data-testid="library-view"]').waitForDisplayed({ timeout: 10000 });
    const cardSelector = `[data-testid="library-book"][data-book-id="${book.id}"]`;
    await $(`${cardSelector} [data-testid="book-delete-button"]`).click();
    await browser.waitUntil(
      async () => !(await $(cardSelector).isExisting()),
      { timeout: 6000, timeoutMsg: 'Book card was not removed' },
    );
    const remaining = await listAnnotations(book.id);
    assert.deepEqual(remaining, []);
  });
});
