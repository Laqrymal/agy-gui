const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('thinking opens while streaming and folds once at each visible phase boundary', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const emit = packet => page.evaluate(event => window.emit(event), packet);
  const update = body => emit({ type: 'session_update', params: { sessionId: 'A', update: body } });
  const thought = text => update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
  const answer = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  const blocks = page.locator('.tui-thinking');
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Fixture turn');
  await input.press('Enter');
  const req = await page.waitForFunction(() => messages.find(m => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();

  await thought('First thought');
  await blocks.first().locator('button[aria-expanded=true]').waitFor();
  await update({ sessionUpdate: 'usage_update', used: 2, size: 1000 });
  await thought(' continued');
  assert.equal(await blocks.count(), 1);
  await answer('First answer');
  await blocks.first().locator('button[aria-expanded=false]').waitFor();
  await blocks.first().locator('button').click();
  await answer(' continued');
  await blocks.first().locator('button[aria-expanded=true]').waitFor();

  let index = 1;
  for (const [phase, end] of [
    ['tool', () => update({ sessionUpdate: 'tool_call', toolCallId: 'call', title: 'Read', status: 'in_progress' })],
    ['plan', () => update({ sessionUpdate: 'plan', entries: [] })],
    ['approval', () => emit({ type: 'permission_request', sessionId: 'A', requestId: 'p', toolCall: {},
      options: [{ optionId: 'no', kind: 'reject_once', name: 'Deny' }] })],
    ['turn end', () => emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } })],
  ]) {
    await thought('Thinking before ' + phase);
    const block = blocks.nth(index++);
    await block.locator('button[aria-expanded=true]').waitFor();
    await end();
    await block.locator('button[aria-expanded=false]').waitFor();
    assert.equal(await block.locator('.tty-fold').evaluate(el => el.clientHeight), 0);
  }

  // Expand-all is an action, not a standing preference for freshly mounted history.
  await page.keyboard.press('Control+o');
  await blocks.last().locator('button[aria-expanded=true]').waitFor();
  await expandWorkspace(page, '/fixture');
  const chat = id => page.locator('.session-item').filter({ hasText: 'Conversation ' + id }).click();
  await chat('B');
  await page.waitForFunction(() => !document.querySelector('.tui-thinking'));
  await chat('A');
  await blocks.last().locator('button[aria-expanded=false]').waitFor();
});
