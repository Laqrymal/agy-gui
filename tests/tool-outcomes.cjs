const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('tool dots show reported outcomes for live calls, independent retries and replay', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'A'));
  const emit = update => page.evaluate(update => window.emit({
    type: 'session_update', params: { sessionId: 'A', update },
  }), update);
  const call = (id, status, extra = {}) => ({ sessionUpdate: 'tool_call', kind: 'execute', toolCallId: id, status, ...extra });
  const patch = (id, extra) => ({ sessionUpdate: 'tool_call_update', toolCallId: id, ...extra });
  const labels = () => page.locator('.tool-status-glyph').evaluateAll(dots => dots.map(dot => dot.title));
  const pending = call('first', 'pending');
  await emit(pending);
  assert.deepEqual(await labels(), ['Pending']);
  await emit(patch('first', { status: 'in_progress' }));
  assert.deepEqual(await labels(), ['Running']);

  const events = [
    patch('first', { status: 'completed', rawOutput: { exit_code: 1 } }),
    patch('first', { status: 'completed', rawOutput: { output: 'late chunk' } }),
    call('retry', 'completed', { rawOutput: { exit_code: 0, output: 'Command exited with code 1.' } }),
    call('missing', 'completed'),
    call('read', 'completed', { kind: 'read' }),
    call('bad-read', 'completed', { kind: 'read', rawOutput: { isError: true } }),
    call('cancel', 'cancelled'),
    call('incomplete', 'in_progress'),
  ];
  for (const event of events) await emit(event);
  const expected = ['Failed · exit code 1', 'Succeeded · exit code 0', 'Outcome not reported', 'Succeeded', 'Failed', 'Cancelled'];
  assert.deepEqual(await labels(), [...expected, 'Running']);
  const lateResult = patch('missing', { rawOutput: { exitCode: '2' } });
  await emit(lateResult);
  assert.equal((await labels())[2], 'Failed · exit code 2');
  await page.evaluate(updates => { window.replay = { B: updates }; }, [pending, ...events]);
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'B'));
  assert.deepEqual(await labels(), [...expected, 'Outcome not reported']);
  const colors = await page.locator('.tool-status-glyph').evaluateAll(dots => dots.map(d => getComputedStyle(d).color));
  assert.notEqual(colors[0], colors[1]);
  assert.notEqual(colors[1], colors[2]);
  assert.equal(colors[0], colors[4]);
});
