const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('sidebar shows a blinking running label while streaming and an unread marker for finished background replies', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  await expandWorkspace(page, '/fixture');

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  const itemA = page.locator('.session-item').filter({ hasText: 'Conversation A' });
  const itemB = page.locator('.session-item').filter({ hasText: 'Conversation B' });

  const startTurn = async (sessionId, text) => {
    await input.fill(text);
    await input.press('Enter');
    const req = await page.waitForFunction(
      ({ sessionId, text }) =>
        messages.findLast((m) => m.type === 'prompt' && m.sessionId === sessionId && m.prompt[0]?.text === text),
      { sessionId, text }
    );
    return (await req.jsonValue()).reqId;
  };

  // 1. Start turn in A: running label + blinking light appears on A
  const reqA = await startTurn('A', 'Run task in A');
  await itemA.locator('.session-running-label').waitFor();
  assert.equal(await itemA.getAttribute('data-running'), 'true');
  assert.equal(await itemA.getAttribute('data-unread'), 'false');
  const animName = await itemA.locator('.session-running-light').evaluate((el) => getComputedStyle(el).animationName);
  assert.equal(animName, 'session-light-blink');

  // 2. Switch to B while A is still running -> A keeps running label
  await itemB.click();
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_load' && m.sessionId === 'B'));
  assert.equal(await itemA.getAttribute('data-running'), 'true');
  assert.equal(await itemA.locator('.session-running-label').count(), 1);

  // 3. A finishes in the background while viewing B -> A switches from running label to unread marker
  await page.evaluate((reqId) => {
    emit({
      type: 'session_update',
      params: { sessionId: 'A', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reply from A.' } } },
    });
    emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  }, reqA);

  await itemA.locator('.session-unread-dot').waitFor();
  assert.equal(await itemA.getAttribute('data-running'), 'false');
  assert.equal(await itemA.getAttribute('data-unread'), 'true');
  assert.equal(await itemA.locator('.session-running-label').count(), 0);

  // 4. B runs and finishes while currently open -> shows running, then neither running nor unread
  const reqB = await startTurn('B', 'Run task in B');
  await itemB.locator('.session-running-label').waitFor();
  await page.evaluate((reqId) => {
    emit({
      type: 'session_update',
      params: { sessionId: 'B', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reply from B.' } } },
    });
    emit({ type: 'turn_finished', sessionId: 'B', reqId, result: { stopReason: 'end_turn' } });
  }, reqB);
  await page.waitForFunction(
    () => document.querySelector('.session-item[data-active=true]')?.getAttribute('data-running') === 'false'
  );
  assert.equal(await itemB.getAttribute('data-unread'), 'false');
  assert.equal(await itemB.locator('.session-unread-dot').count(), 0);

  // 5. Clicking A clears its unread marker immediately
  await itemA.click();
  await page.getByText('Reply from A.', { exact: true }).waitFor();
  assert.equal(await itemA.getAttribute('data-unread'), 'false');
  assert.equal(await itemA.locator('.session-unread-dot').count(), 0);

  // 6. Cancelled background turn does not mark unread
  await itemB.click();
  const reqBCancel = await startTurn('B', 'Cancel me');
  await itemB.locator('.session-running-label').waitFor();
  await itemA.click();
  await page.evaluate((reqId) => {
    emit({ type: 'turn_finished', sessionId: 'B', reqId, result: { stopReason: 'cancelled' } });
  }, reqBCancel);
  await page.waitForFunction(() => {
    const el = [...document.querySelectorAll('.session-item')].find((n) => n.textContent.includes('Conversation B'));
    return el?.getAttribute('data-running') === 'false';
  });
  assert.equal(await itemB.getAttribute('data-unread'), 'false');
  assert.equal(await itemB.locator('.session-unread-dot').count(), 0);
});
