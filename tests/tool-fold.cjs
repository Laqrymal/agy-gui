const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

test('successful tool outputs fold once, including when first displayed from history', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const emit = update => page.evaluate(update => window.emit({
    type: 'session_update', params: { sessionId: 'A', update }
  }), update);
  const diff = [{ type: 'diff', path: 'notes.md', newText: 'one\ntwo' }];
  const tool = { sessionUpdate: 'tool_call', toolCallId: 'w1', name: 'write_file', content: diff };
  await emit({ ...tool, status: 'in_progress' });
  const row = page.locator('.tui-tool').first();
  await row.locator('button[aria-expanded=true]').waitFor();
  await emit({ sessionUpdate: 'tool_call_update', toolCallId: 'w1', status: 'completed' });
  await row.locator('button[aria-expanded=false]').waitFor();
  assert.match(await row.locator('.tool-summary-line').innerText(), /notes.md.*\+2/);
  assert.equal(await row.locator('.tty-fold').evaluate(el => el.clientHeight), 0);
  await row.locator('button').click();
  await emit({ sessionUpdate: 'tool_call_update', toolCallId: 'w1', content: diff });
  await row.locator('.tool-status-glyph[data-status=completed]').waitFor();
  assert.equal(await row.locator('button').getAttribute('aria-expanded'), 'true');
  await emit({ ...tool, toolCallId: 'w2', status: 'completed' });
  await page.locator('.tui-tool').nth(1).locator('button[aria-expanded=false]').waitFor();
  await page.keyboard.press('Control+o');
  await page.locator('.tui-tool').nth(1).locator('button[aria-expanded=true]').waitFor();
});

test('a folded large diff keeps its summary and reconstructs every line on demand', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(() => emit({ type: 'session_update', params: { sessionId: 'A', update: {
    sessionUpdate: 'tool_call', toolCallId: 'large', name: 'write_file', status: 'completed',
    content: [{ type: 'diff', path: 'result.md', newText: Array.from({length: 1200},(_,i) => 'line ' + (i+1)).join('\n') }]
  }}}));
  const row = page.locator('.tui-tool');
  await row.locator('button[aria-expanded=false]').waitFor();
  assert.match(await row.locator('.tool-summary-line').innerText(), /\+1200/);
  assert.equal(await row.locator('.diff-row').count(), 0);
  await row.locator('button').click();
  await row.getByText('line 1200',{exact:true}).waitFor({state:'attached'});
  assert.equal(await row.locator('.diff-row').count(),1200);
  await row.locator('button').click();
  await row.locator('.diff-row').first().waitFor({state:'detached'});
});
