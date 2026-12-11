const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('official update_steps and native ACP plans share one live checklist and keep a per-turn history', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'A'));
  const update = u => page.evaluate(update => emit({ type: 'session_update', params: { sessionId: 'A', update } }), u);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Test plan'); await input.press('Enter');
  const live = page.locator('.tui-plan-bar[data-live=true]');
  const tool = { sessionUpdate: 'tool_call', toolCallId: 'steps-1', title: 'Run update_steps', name: 'update_steps', kind: 'other' };
  const steps = [{ title: 'Inspect', status: 'done' }, { title: 'Implement', status: 'in_progress' }, { title: 'Verify', status: 'pending' }];
  await update({ ...tool, status: 'in_progress' });
  await update({ sessionUpdate: 'tool_call_update', toolCallId: 'steps-1', rawInput: { steps } });
  assert.equal(await live.count(), 0, 'unconfirmed tool input is not a published plan');
  await update({ sessionUpdate: 'tool_call_update', toolCallId: 'steps-1', status: 'completed' });
  await live.locator('summary').waitFor();
  assert.ok(await live.evaluate(el => el.open && !el.closest('.transcript-scroll')));
  assert.match(await live.locator('summary').innerText(), /1\/3/);
  assert.equal(await live.locator('[data-status=in_progress]').innerText(), '[›]\nImplement');
  assert.equal(await page.locator('.tui-tool').count(), 0);
  await update({ ...tool, toolCallId: 'failed', status: 'failed', rawInput: { steps: [] } });
  assert.equal(await live.locator('li').count(), 3);
  await update({ sessionUpdate: 'plan', entries: steps.map(({title}) => ({content: title, status: 'completed'})) });
  assert.equal(await live.evaluate(el => el.open), false);
  await page.evaluate(() => emit({type:'turn_finished', sessionId:'A',
    reqId:messages.find(m => m.type==='prompt').reqId, result:{stopReason:'end_turn'}}));
  await page.locator('.transcript-scroll .tui-plan-bar summary').click();
  assert.equal(await page.locator('.transcript-scroll .plan-item:visible').count(), 3);
  assert.equal(await live.count(), 0);
  await input.fill('An unrelated question'); await input.press('Enter');
  assert.equal(await live.count(), 0, 'old turn does not appear as current');
  await page.evaluate(({tool,steps}) => {
    const user = text => ({sessionUpdate:'user_message_chunk', content:{type:'text',text}});
    window.replay = {B:[user('first'), {...tool,status:'completed',rawInput:{steps}}, user('second'),
      {...tool,toolCallId:'steps-2',status:'completed',rawInput:{steps:steps.slice(0,1)}}]};
  }, {tool,steps});
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({hasText:'Conversation B'}).click();
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'B'));
  assert.deepEqual(await page.locator('.tui-plan-bar summary').allTextContents(), ['Plan1/3','Plan1/1']);
});
