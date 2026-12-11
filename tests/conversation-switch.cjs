// Browser regression for a built renderer. Provide Playwright via NODE_PATH or a local install.
// AGY_RENDERER_DIR may point at the packaged dist directory instead of dist/.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('switching chats preserves concurrent turns, background output, and permissions', async (t) => {
  const page = await openRenderer(t);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  const chat = (letter) => page.locator('.session-item').filter({ hasText: 'Conversation ' + letter }).click();
  const emit = (packet) => page.evaluate(event => window.emit(event), packet);
  const chunk = (sessionId, text) => emit({ type: 'session_update', params: { sessionId,
    update: { sessionUpdate: 'agent_message_chunk', content: { text } } } });
  const start = async (id) => {
    await input.fill('Test prompt ' + id);
    await input.press('Enter');
    const req = await page.waitForFunction(id => messages.find(m => m.type === 'prompt' && m.sessionId === id), id);
    return (await req.jsonValue()).reqId;
  };
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await expandWorkspace(page, '/fixture');
  const a = await start('A');
  await chunk('A', 'Alpha start. ');
  await chat('B');
  const b = await start('B');
  await chunk('A', 'Alpha background.');
  await emit({ type: 'permission_request', requestId: 'permit-A', sessionId: 'A',
    toolCall: { title: 'Fixture permission' }, options: [{ optionId: 'yes', name: 'Allow this once', kind: 'allow_once' }] });
  await chunk('B', 'Beta text.');
  assert.equal(await page.getByText('Alpha background.', { exact: false }).count(), 0);
  await chat('A');
  await page.getByText('Alpha start. Alpha background.', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Allow this once/ }).click();
  await page.locator('.app-shell[data-streaming=true]').waitFor();
  await emit({ type: 'turn_finished', sessionId: 'B', reqId: b, result: { stopReason: 'end_turn' } });
  await page.locator('.app-shell[data-streaming=true]').waitFor();
  await chat('B');
  await page.getByText('Beta text.', { exact: true }).waitFor();
  await page.locator('.app-shell[data-streaming=false]').waitFor();
  await chunk('A', ' Done.');
  await emit({ type: 'turn_finished', sessionId: 'A', reqId: a, result: { stopReason: 'end_turn' } });
  await chat('A');
  await page.getByText('Done.', { exact: false }).waitFor();
  await page.locator('.app-shell[data-streaming=false]').waitFor();
  const messages = await page.evaluate(() => window.messages);
  assert.deepEqual(messages.filter(m => m.type === 'session_load').map(m => m.sessionId), ['B']);
  assert.equal(messages.filter(m => m.type === 'cancel').length, 0);
  assert.deepEqual(messages.filter(m => m.type === 'permission_response').map(m => m.requestId), ['permit-A']);
});

test('a socket burst retains every chunk when completion and navigation precede the next frame', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m=>m.type==='session_new'));
  await expandWorkspace(page, '/fixture');
  const prompt = page.getByRole('textbox',{name:'Prompt input'});
  await prompt.fill('Burst check');
  await prompt.press('Enter');
  await page.waitForFunction(()=>messages.some(m=>m.type==='prompt'));
  const expected = Array.from({length:160},(_,i)=>'word'+i).join(' ');
  await page.evaluate(words => {
    for (const word of words) emit({type:'session_update',params:{sessionId:'A',update:{
      sessionUpdate:'agent_message_chunk',content:{type:'text',text:word+' '}
    }}});
    emit({type:'turn_finished',sessionId:'A',reqId:messages.find(m=>m.type==='prompt').reqId,
      result:{stopReason:'end_turn'}});
    [...document.querySelectorAll('.session-item')].find(el=>el.textContent.includes('Conversation B'))?.querySelector('.session-item-main')?.click();
  }, expected.split(' '));
  await page.waitForFunction(()=>messages.some(m=>m.type==='session_load' && m.sessionId==='B') && !document.querySelector('.assistant-markdown'));
  await page.locator('.session-item').filter({hasText:'Conversation A'}).locator('.session-item-main').click();
  const last = page.locator('.assistant-markdown p').last();
  await last.waitFor();
  assert.equal((await last.textContent()).trim(),expected);
  assert.equal(await page.locator('.app-shell').getAttribute('data-streaming'),'false');
});

test('response cursor belongs only to the current output of a running turn', async t => {
  const page = await openRenderer(t);
  const cursor = page.locator('.stream-cursor');
  const update = body => page.evaluate(update => emit({type:'session_update', params:{sessionId:'A', update}}), body);
  const reply = text => update({sessionUpdate:'agent_message_chunk', content:{type:'text', text}});
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'A'));
  // A replay chunk can arrive after the session is already shown as idle.
  await reply('Restored reply');
  await page.getByText('Restored reply', {exact:true}).waitFor();
  assert.equal(await cursor.count(), 0, 'idle history must not blink');
  const input = page.getByRole('textbox', {name:'Prompt input'});
  await input.fill('Another turn'); await input.press('Enter');
  await page.waitForFunction(() => messages.some(m => m.type === 'prompt'));
  assert.equal(await cursor.count(), 0, 'a new turn must not reactivate an older reply');
  await reply('Working');
  await page.getByText('Working', {exact:true}).waitFor();
  await cursor.waitFor({state:'visible'});
  assert.equal(await cursor.count(), 1);
  await update({sessionUpdate:'tool_call', toolCallId:'read', name:'read_file', status:'in_progress'});
  await page.waitForFunction(() => document.querySelectorAll('.stream-cursor').length === 0);
  assert.equal(await cursor.count(), 0, 'no text cursor while a tool is the active row');
  await reply('Final answer');
  await page.getByText('Final answer', {exact:true}).waitFor();
  await cursor.waitFor({state:'visible'});
  assert.equal(await cursor.count(), 1);
  await page.evaluate(() => emit({type:'turn_finished',sessionId:'A',
    reqId:messages.find(m=>m.type==='prompt').reqId,result:{stopReason:'end_turn'}}));
  await page.locator('.app-shell[data-streaming=false]').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.stream-cursor').length === 0);
  assert.equal(await cursor.count(), 0);
  await reply('Late output');
  await page.getByText('Late output', {exact:true}).waitFor();
  assert.equal(await cursor.count(), 0);
});
