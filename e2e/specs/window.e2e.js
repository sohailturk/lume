import assert from 'node:assert/strict';

describe('Lume window', () => {
  it('opens the main window and shows the library view', async () => {
    const heading = await $('h1');
    await heading.waitForDisplayed({ timeout: 30000 });

    assert.equal(await heading.getText(), 'Your Library');
    assert.equal(await browser.getTitle(), 'Lume');

    const addButton = await $('[data-testid="library-add-button"]');
    assert.equal(await addButton.isDisplayed(), true);
    assert.equal(await addButton.getText(), 'Add Book');
  });
});
