import assert from 'node:assert/strict';

describe('Lume window', () => {
  it('opens the main window and shows the placeholder', async () => {
    const heading = await $('h1');
    await heading.waitForDisplayed({ timeout: 30000 });

    assert.equal(await heading.getText(), 'Hello Reader');
    assert.equal(await browser.getTitle(), 'Lume');
  });
});
