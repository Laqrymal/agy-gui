const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('sidebar rename button renames any session inline, syncs via WS, and survives ACP title updates', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'rename_session') {
            respond({ type: 'session_renamed', sessionId: msg.sessionId, title: msg.title });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  // Rename an inactive session (Conversation B) without switching active session away from A
  await expandWorkspace(page, '/fixture');
  const rowB = page.locator('.session-item').filter({ hasText: 'Conversation B' });
  await rowB.hover();
  const renameBtnB = rowB.getByRole('button', { name: 'Rename Conversation B' });
  await renameBtnB.waitFor({ state: 'visible' });
  await renameBtnB.click();

  const inputB = page.locator('.session-rename-input');
  await inputB.waitFor({ state: 'visible' });
  assert.equal(await inputB.inputValue(), 'Conversation B');

  // Escape cancels cleanly without renaming
  await inputB.fill('Discarded Draft');
  await inputB.press('Escape');
  await inputB.waitFor({ state: 'detached' });
  assert.equal((await rowB.locator('.session-item-title').textContent()).trim(), 'Conversation B');

  // Reopen rename and save with Enter
  await rowB.hover();
  await renameBtnB.click();
  await inputB.fill('Physics Benchmark');
  await inputB.press('Enter');
  await inputB.waitFor({ state: 'detached' });

  const renamedRowB = page.locator('.session-item').filter({ hasText: 'Physics Benchmark' });
  await renamedRowB.waitFor({ state: 'visible' });
  // Active session is still A (clicking rename did not trigger session_load for B)
  assert.equal(
    await page.evaluate(() => window.messages.some((m) => m.type === 'session_load' && m.sessionId === 'B')),
    false,
  );
  const renameMsg = await page.evaluate(() => window.messages.find((m) => m.type === 'rename_session'));
  assert.deepEqual(
    { sessionId: renameMsg?.sessionId, title: renameMsg?.title },
    { sessionId: 'B', title: 'Physics Benchmark' },
  );

  // Rename active session A and verify custom title survives a later ACP session_info_update
  const rowA = page.locator('.session-item').filter({ hasText: 'Conversation A' });
  await rowA.hover();
  await rowA.getByRole('button', { name: 'Rename Conversation A' }).click();
  const inputA = page.locator('.session-rename-input');
  await inputA.fill('Main Workspace Chat');
  await inputA.press('Enter');
  await inputA.waitFor({ state: 'detached' });

  await page.locator('.session-item').filter({ hasText: 'Main Workspace Chat' }).waitFor({ state: 'visible' });
  await page.evaluate(() => {
    window.emit({
      type: 'session_update',
      params: { sessionId: 'A', update: { sessionUpdate: 'session_info_update', title: 'Auto Generated Title' } },
    });
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  assert.equal(
    await page.locator('.session-item[data-active="true"] .session-item-title').textContent(),
    'Main Workspace Chat',
  );
});
