const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('window sliders control native transparency independently from text and restore the saved backdrop', {
  skip: process.platform !== 'darwin' || !process.env.AGY_TEST_ELECTRON,
}, async t => {
  const desktopAppDir = path.dirname(path.resolve(process.env.AGY_RENDERER_DIR || 'dist'));
  const appearance = { textOpacity: 85 };
  let app;
  const page = await openRenderer(t, {
    desktopAppDir,
    onElectron: instance => { app = instance; },
    prepare: page => page.route('**/api/agy/settings', async route => {
      if (route.request().method() === 'POST') Object.assign(appearance, route.request().postDataJSON().appearance);
      await route.fulfill({ json: { ok: true, settings: { appearance, trustedWorkspaces: [], plugins: [] } } });
    }),
  });
  async function openSettings() {
    await page.locator('.sidebar-settings-btn').click();
    await page.getByRole('navigation', { name: 'Settings categories' }).getByText('appearance', { exact: true }).click();
  }
  async function checkComposition(native, surface) {
    const windowOpacity = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getOpacity());
    assert.ok(Math.abs(windowOpacity - native) < 0.005, 'native opacity: ' + windowOpacity);
    const rendered = await page.locator('#root').evaluate(root => Number(getComputedStyle(root).opacity));
    assert.ok(Math.abs(rendered - surface) < 0.001, 'renderer opacity: ' + rendered);
  }
  await openSettings();
  const opacity = page.getByRole('slider', { name: 'Interface Opacity' });
  const blur = page.getByRole('slider', { name: 'Backdrop Blur' });
  assert.equal(await opacity.inputValue(), '100');
  assert.equal(await blur.inputValue(), '0');
  await opacity.fill('60');
  await checkComposition(0.6, 1);
  assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgba(0, 0, 0, 0)');
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && r.request().postDataJSON()?.appearance?.backdropBlur === 50);
  await blur.fill('50');
  await saved;
  await checkComposition(0.8, 0.75);
  await page.evaluate(() => localStorage.removeItem('agy.appearance'));
  await page.reload();
  await openSettings();
  assert.equal(await opacity.inputValue(), '60');
  assert.equal(await blur.inputValue(), '50');
  await checkComposition(0.8, 0.75);
  await blur.fill('100');
  await checkComposition(1, 0.6);
  await page.getByRole('button', { name: 'Reset window appearance' }).click();
  await checkComposition(1, 1);
  assert.equal(await blur.inputValue(), '0');
  assert.equal(await opacity.inputValue(), '100');
  assert.equal(await page.getByRole('slider', { name: 'Text Opacity' }).inputValue(), '85');
  assert.notEqual(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgba(0, 0, 0, 0)');
});
