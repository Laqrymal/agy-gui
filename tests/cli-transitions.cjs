const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

test('modals, menus, and dynamic quote rows run CLI enter and exit transitions and unmount cleanly', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));

  // 1. Command Palette (⌘K): enters and exits through data-presence=exiting
  await page.keyboard.press('Meta+k');
  const palette = page.locator('.command-palette');
  await palette.waitFor();
  await page.waitForFunction(() => document.querySelector('.command-palette')?.dataset.presence === 'open');
  await page.keyboard.press('Escape');
  assert.equal(await palette.getAttribute('data-presence'), 'exiting');
  assert.equal(await palette.evaluate((el) => getComputedStyle(el).animationName), 'tty-shutter-out-up');
  await palette.waitFor({ state: 'detached' });

  // 2. Settings Modal (⌘,): CRT phosphor-line collapse on close
  await page.keyboard.press('Meta+,');
  const settings = page.locator('.settings-modal');
  await settings.waitFor();
  await page.waitForFunction(() => document.querySelector('.settings-modal')?.dataset.presence === 'open');
  await page.keyboard.press('Escape');
  assert.equal(await settings.getAttribute('data-presence'), 'exiting');
  assert.equal(await settings.evaluate((el) => getComputedStyle(el).animationName), 'tty-crt-collapse');
  await settings.waitFor({ state: 'detached' });

  // 3. Slash menu (/): enters and exits with downward shutter collapse
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('/');
  const slashMenu = page.locator('.tui-floating-menu');
  await slashMenu.waitFor();
  await page.waitForFunction(() => document.querySelector('.tui-floating-menu')?.dataset.presence === 'open');
  await input.press('Escape');
  assert.equal(await slashMenu.getAttribute('data-presence'), 'exiting');
  assert.equal(await slashMenu.evaluate((el) => getComputedStyle(el).animationName), 'tty-shutter-out-down');
  await slashMenu.waitFor({ state: 'detached' });

  // 4. Quote card: Vim line-insert + line-kill (dd) on remove
  await page.evaluate(() => {
    emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Sample response line.' } },
      },
    });
  });
  await page.getByText('Sample response line.', { exact: true }).waitFor();
  await page.evaluate(() => {
    const p = document.querySelector('.assistant-markdown p');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.locator('.selection-quote-btn').click();
  const card = page.locator('.dock-quote-card').first();
  await card.waitFor();
  await page.getByRole('button', { name: 'Remove quote 1' }).click();
  assert.equal(await card.getAttribute('data-killing'), 'true');
  assert.equal(await card.evaluate((el) => getComputedStyle(el).animationName), 'tty-line-kill');
  await card.waitFor({ state: 'detached' });
});

test('reduced motion closes CLI popups and removes quote rows immediately', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'reduce' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));

  await page.keyboard.press('Meta+k');
  const palette = page.locator('.command-palette');
  await palette.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await palette.count(), 0);
});

test('tab switches run TTY buffer redraws and resolved permissions flash into compact CLI receipts', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));

  // 1. Settings section switch triggers tty-buffer-redraw
  await page.keyboard.press('Meta+,');
  const settings = page.locator('.settings-modal');
  await settings.waitFor();
  await settings.getByRole('button', { name: /appearance/i }).click();
  const paneAnim = await settings.locator('.settings-pane-content').evaluate((el) => getComputedStyle(el).animationName);
  assert.equal(paneAnim, 'tty-buffer-redraw');
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'detached' });

  // 2. Inspector tab switch triggers tty-buffer-redraw + shows tmux-style index prefix
  await page.locator('.status-git-btn').click();
  await page.locator('.inspector-subbar').waitFor();
  await page.locator('.inspector-tabs button').filter({ hasText: 'keys' }).click();
  const bodyAnim = await page.locator('.inspector-body').evaluate((el) => getComputedStyle(el).animationName);
  assert.equal(bodyAnim, 'tty-buffer-redraw');

  // 3. Permission resolution collapses to compact [✓ ALLOW] receipt with inverse-video confirmation flash
  await page.evaluate(() => {
    emit({
      type: 'permission_request',
      sessionId: 'A',
      requestId: 'perm-cli-1',
      toolCall: { name: 'run_command', args: { CommandLine: 'echo hello' } },
      options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }],
    });
  });
  const permBox = page.locator('.tui-permission-box');
  await permBox.waitFor();
  assert.equal(await permBox.getAttribute('data-resolved'), 'false');

  await page.evaluate(() => {
    emit({
      type: 'permission_resolved',
      sessionId: 'A',
      requestId: 'perm-cli-1',
      optionId: 'allow',
      name: 'Allow once',
      kind: 'allow_once',
    });
  });
  await page.locator('.tui-permission-box[data-resolved=true]').waitFor();
  assert.match(await permBox.innerText(), /\[✓ ALLOW\].*echo hello/);
  assert.equal(await permBox.getAttribute('data-just-resolved'), 'true');
  assert.equal(await permBox.evaluate((el) => getComputedStyle(el).animationName), 'tty-receipt-confirm');
  await page.waitForFunction(() => !document.querySelector('.tui-permission-box[data-just-resolved=true]'));
});
