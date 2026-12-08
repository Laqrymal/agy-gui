const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('mid-turn messages queue like agy CLI, edit with ArrowUp, auto-dispatch on finish, and support Alt+M immediate steering', async (t) => {
  const settingsPatches = [];
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/agy/settings', async (route) => {
        if (route.request().method() === 'POST') {
          const body = JSON.parse(route.request().postData() || '{}');
          settingsPatches.push(body);
          await route.fulfill({ json: { ok: true, settings: { queuedMessages: body.queuedMessages ?? 'next-invocation' } } });
          return;
        }
        await route.fulfill({ json: { ok: true, settings: { queuedMessages: 'next-invocation' } } });
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });

  // 1. Start Turn 1
  await input.fill('First turn');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.streaming === 'true');
  const firstPrompt = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').at(-1));
  assert.ok(firstPrompt);

  // 2. Submit two follow-ups while streaming -> both queue without interrupting Turn 1
  await input.fill('Follow-up one');
  await input.press('Enter');
  await input.fill('Follow-up two');
  await input.press('Enter');

  const tray = page.locator('.dock-queue-tray');
  await tray.waitFor({ state: 'visible' });
  assert.equal(await tray.locator('.dock-queue-item').count(), 2);
  assert.equal(
    await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').length),
    1,
    'queued messages must wait while in next-turn mode',
  );

  // 3. ArrowUp on empty input pulls the last queued message back for editing (agy CLI behavior)
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), 'Follow-up two');
  assert.equal(await tray.locator('.dock-queue-item').count(), 1);
  await input.fill('Follow-up two (edited)');
  await input.press('Enter');
  assert.equal(await tray.locator('.dock-queue-item').count(), 2);

  // 4. Turn 1 finishes normally -> Follow-up one auto-dispatches immediately
  await page.evaluate((reqId) => {
    window.emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  }, firstPrompt.reqId);

  await page.waitForFunction(() => window.messages.filter((m) => m.type === 'prompt').length === 2);
  const secondPrompt = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').at(-1));
  assert.equal(secondPrompt.prompt.at(-1).text, 'Follow-up one');
  await page.waitForFunction(() => document.querySelectorAll('.dock-queue-item').length === 1);

  // 5. Manual Esc stop must NOT auto-fire remaining queued messages
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    (id) => window.messages.some((m) => m.type === 'cancel' && m.reqId === id),
    secondPrompt.reqId,
  );
  await page.evaluate((reqId) => {
    window.emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'cancelled' } });
  }, secondPrompt.reqId);
  await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.streaming === 'false');
  assert.equal(await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').length), 2);
  assert.equal(await tray.locator('.dock-queue-item').count(), 1);

  // Clicking [↵] on the parked queued message sends it now
  await tray.getByRole('button', { name: 'Send queued message 1' }).click();
  await page.waitForFunction(() => window.messages.filter((m) => m.type === 'prompt').length === 3);
  const thirdPrompt = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').at(-1));
  assert.equal(thirdPrompt.prompt.at(-1).text, 'Follow-up two (edited)');

  // 6. Toggle to immediate steering mode via Alt+M (matching agy CLI)
  await page.keyboard.press('Alt+m');
  await page.waitForFunction(() => {
    const ta = document.querySelector('.dock-textarea');
    return ta && ta.getAttribute('placeholder')?.includes('Steer turn');
  });
  assert.ok(settingsPatches.some((p) => p.queuedMessages === 'send-immediately'));

  // Sending a message mid-turn in immediate mode cancels active turn and dispatches right when cancel settles
  await input.fill('Immediate steer!');
  await input.press('Enter');
  await page.waitForFunction(
    (id) => window.messages.some((m) => m.type === 'cancel' && m.reqId === id),
    thirdPrompt.reqId,
  );
  await page.evaluate((reqId) => {
    window.emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'cancelled' } });
  }, thirdPrompt.reqId);
  await page.waitForFunction(() => window.messages.filter((m) => m.type === 'prompt').length === 4);
  const steeredPrompt = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').at(-1));
  assert.equal(steeredPrompt.prompt.at(-1).text, 'Immediate steer!');
});
