const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('text color and opacity preview live, restore from saved settings, and reset to the current theme', async t => {
  let appearance = {};
  const settings = {
    desktopSecurity: { autoExecutionPolicy: 'proceed-in-sandbox', terminalSandbox: null,
      nonWorkspaceFileAccessPolicy: 'ask', configured: false },
    allowNonWorkspaceAccess: false, queuedMessages: 'send-immediately', verboseSteps: true,
    notifications: true, keepComputerAwake: false, autoCheckUpdates: true,
    workspaces: [], allowList: [], denyList: [], trustedWorkspaces: [], projectNotes: {}, plugins: [],
  };
  const page = await openRenderer(t, {
    prepare: page => page.route('**/api/agy/settings', async route => {
      if (route.request().method() === 'POST') {
        appearance = { ...appearance, ...route.request().postDataJSON().appearance };
      }
      await route.fulfill({ json: { ok: true, settings: { ...settings, appearance } } });
    }),
  });
  const openAppearance = async () => {
    await page.locator('.sidebar-settings-btn').click();
    await page.getByRole('navigation', { name: 'Settings categories' }).getByText('appearance', { exact: true }).click();
  };
  const text = page.locator('.settings-font-preview-line').first().locator('span').last();
  const code = page.locator('.settings-font-preview-line').last().locator('span').last();
  const colorOf = async locator => locator.evaluate(node => {
    const context = document.createElement('canvas').getContext('2d');
    context.fillStyle = getComputedStyle(node).color;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  });
  const expected = [128, 192, 240, 153];
  await openAppearance();
  const defaultColor = await colorOf(text);
  const originalCode = await colorOf(code);
  const picker = page.getByLabel('Text Color', { exact: true });
  const opacity = page.getByRole('slider', { name: 'Text Opacity' });
  await picker.waitFor({ timeout: 2000 });
  const saved = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.url().endsWith('/api/agy/settings') && response.request().postDataJSON().appearance?.textOpacity === 60);
  await picker.fill('#80c0f0');
  await opacity.fill('60');
  assert.deepEqual(await colorOf(text), expected);
  assert.deepEqual(await colorOf(page.locator('body')), expected);
  assert.deepEqual(await colorOf(code), originalCode, 'keep syntax accents unchanged');
  await saved;
  assert.deepEqual(appearance, { textColor: '#80c0f0', textOpacity: 60 });

  // Packaged AGY uses a fresh loopback port on restart, so localStorage alone is not enough.
  await page.evaluate(() => localStorage.removeItem('agy.appearance'));
  await page.reload();
  await openAppearance();
  assert.equal(await picker.inputValue(), '#80c0f0');
  assert.equal(await opacity.inputValue(), '60');
  assert.deepEqual(await colorOf(text), expected);

  await page.getByRole('button', { name: 'Reset text appearance' }).click();
  assert.equal(await opacity.inputValue(), '100');
  assert.deepEqual(await colorOf(text), defaultColor);

  // Light custom text color on dark themes must automatically fall back to crisp dark ink on paper
  // and return cleanly when switching back to a dark theme (without manual resets).
  await picker.fill('#e8e8e8');
  assert.deepEqual(await colorOf(text), [232, 232, 232, 255]);
  await page.getByRole('button', { name: 'paper', exact: true }).click();
  assert.deepEqual(await colorOf(text), [20, 22, 26, 255]);
  assert.match(await page.locator('.settings-text-value').first().innerText(), /auto/i);
  await page.getByRole('button', { name: 'arasaka', exact: true }).click();
  assert.deepEqual(await colorOf(text), [232, 232, 232, 255]);

  // And vice versa: dark custom color on paper falls back cleanly on dark themes.
  await page.getByRole('button', { name: 'paper', exact: true }).click();
  await picker.fill('#1a1d24');
  assert.deepEqual(await colorOf(text), [26, 29, 36, 255]);
  await page.getByRole('button', { name: 'arasaka', exact: true }).click();
  assert.deepEqual(await colorOf(text), [239, 239, 239, 255]);
});
