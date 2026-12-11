import assert from 'node:assert/strict';

describe('Lume window', () => {
  it('opens the main window and shows the empty reader state', async () => {
    const heading = await $('h1');
    await heading.waitForDisplayed({ timeout: 30000 });

    assert.equal(await heading.getText(), 'Open an EPUB or Markdown file to start reading');
    assert.equal(await browser.getTitle(), 'Lume');

    const openButton = await $('[data-testid="open-book-button"]');
    assert.equal(await openButton.isDisplayed(), true);
    assert.equal(await openButton.getText(), 'Open Book');
  });
});
