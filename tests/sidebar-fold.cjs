const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('fold buttons independently reclaim chat space and reopen the same sidebar content', async t => {
  const page = await openRenderer(t);
  const control = (action, side) => page.getByRole('button', { name: action + ' ' + side + ' sidebar', exact: true });
  const chatWidth = () => page.locator('main').evaluate(el => el.clientWidth);
  const filter = page.getByRole('textbox', { name: 'Filter sessions' });
  const draft = page.getByRole('textbox', { name: 'Prompt input' });
  await filter.fill('Conversation A');
  await draft.fill('Keep this draft');
  await page.getByTitle('Account quota (/usage)').click();
  const bothOpen = await chatWidth();
  await control('Fold', 'left').click();
  assert.equal(await filter.isVisible(), false);
  assert.equal(await control('Unfold', 'left').getAttribute('aria-expanded'), 'false');
  const leftFolded = await chatWidth();
  assert.ok(leftFolded > bothOpen);
  await control('Fold', 'right').click();
  assert.equal(await page.locator('.tui-inspector').isVisible(), false);
  assert.ok(await chatWidth() > leftFolded);
  await control('Unfold', 'right').press('Enter');
  assert.equal(await page.locator('.tui-inspector:visible').getAttribute('data-tab'), 'usage');
  assert.equal(await chatWidth(), leftFolded);
  await page.keyboard.press('Meta+b');
  assert.equal(await control('Fold', 'left').getAttribute('aria-expanded'), 'true');
  assert.equal(await filter.inputValue(), 'Conversation A');
  assert.equal(await chatWidth(), bothOpen);
  assert.equal(await draft.inputValue(), 'Keep this draft');

  // At narrow widths the sidebars overlay the chat without ballooning wider.
  const desktopInspectorWidth = await page.locator('.tui-inspector').evaluate(el => Math.round(el.getBoundingClientRect().width));
  await page.setViewportSize({ width: 960, height: 700 });
  const narrowInspectorWidth = await page.locator('.tui-inspector').evaluate(el => Math.round(el.getBoundingClientRect().width));
  assert.equal(narrowInspectorWidth, desktopInspectorWidth, 'narrow viewport must not widen the right sidebar');
  for (const side of ['left', 'right']) {
    await control('Fold', side).click();
    await control('Unfold', side).click();
  }
});
