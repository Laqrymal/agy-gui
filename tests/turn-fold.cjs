const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('turn activity stays visible while streaming and auto-folds once the response finishes', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const emit = packet => page.evaluate(event => window.emit(event), packet);
  const update = body => emit({ type: 'session_update', params: { sessionId: 'A', update: body } });

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Inspect and edit notes.md');
  await input.press('Enter');
  const req = await page.waitForFunction(() => messages.find(m => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();

  await update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking notes.md' } });
  await update({
    sessionUpdate: 'tool_call',
    toolCallId: 'r1',
    name: 'read_file',
    title: 'notes.md',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: 'hello' } }],
  });
  await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Applying edit now.' } });
  await update({
    sessionUpdate: 'tool_call',
    toolCallId: 'e1',
    name: 'edit_file',
    title: 'notes.md',
    status: 'completed',
    content: [{ type: 'diff', path: 'notes.md', oldText: 'hello', newText: 'hello world' }],
  });
  await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done updating notes.md.' } });

  // While streaming, intermediate work is visible and no turn-process fold exists yet.
  await page.locator('.tui-assistant-turn').filter({ hasText: 'Done updating notes.md.' }).waitFor();
  assert.equal(await page.locator('.tui-turn-process').count(), 0);
  assert.equal(await page.locator('.tui-tool').count(), 2);
  assert.equal(await page.locator('.tui-assistant-turn').count(), 2);

  // Finish the turn: everything between prompt and final response folds automatically.
  await emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  const fold = page.locator('.tui-turn-process').first();
  const toggle = fold.locator('.turn-process-toggle');
  await fold.locator('.turn-process-toggle[aria-expanded=false]').waitFor();
  assert.match(await fold.locator('.turn-process-summary').innerText(), /2 tools.*1 thought.*1 update.*Read, Edit/s);
  await page.waitForFunction(() => document.querySelectorAll('.tui-tool').length === 0);

  // Only the final assistant response remains visible outside the fold.
  assert.equal(await page.locator('.tui-assistant-turn').count(), 1);
  assert.match(await page.locator('.tui-assistant-turn').innerText(), /Done updating notes\.md\./);

  const card = page.locator('.turn-diff-card');
  assert.equal(await card.locator('.turn-diff-branch').innerText(), '(workspace)');
  await card.locator('.turn-diff-toggle').click();
  assert.equal(await card.locator('.tui-diff-path').innerText(), 'notes.md');
  assert.equal(await card.locator('.turn-diff-actions button, [title="Stage this file"]').count(), 0);

  // Clicking the summary unfolds all intermediate steps in chronological order.
  await toggle.click();
  await fold.locator('.turn-process-toggle[aria-expanded=true]').waitFor();
  assert.equal(await fold.locator('.tui-tool').count(), 2);
  assert.equal(await fold.locator('.tui-thinking').count(), 1);
  assert.equal(await fold.locator('.tui-assistant-turn').count(), 1);

  // Clicking again folds them back up.
  await toggle.click();
  await fold.locator('.turn-process-toggle[aria-expanded=false]').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.tui-tool').length === 0);

  // Ctrl+O expands the folded turn activity and does not persist to freshly mounted history.
  await page.keyboard.press('Control+o');
  await fold.locator('.turn-process-toggle[aria-expanded=true]').waitFor();

  await page.evaluate(() => {
    window.replay = {
      B: [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Run check' } },
        { sessionUpdate: 'tool_call', toolCallId: 'b1', name: 'run_command', status: 'failed', rawOutput: { exit_code: 1 } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All green.' } },
      ],
    };
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  const histFold = page.locator('.tui-turn-process').first();
  await histFold.locator('.turn-process-toggle[aria-expanded=false]').waitFor();
  const histSummary = await histFold.locator('.turn-process-summary').innerText();
  assert.match(histSummary, /1 tool.*Bash/s);
  assert.doesNotMatch(histSummary, /failed/i);
  const dotColor = await histFold.locator('.turn-process-dot').evaluate((el) => getComputedStyle(el).color);
  const orangeColor = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ansi-orange)';
    document.querySelector('.app-shell').appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  assert.equal(dotColor, orangeColor);
});

test('chat folds run opening and closing motion phases cleanly and settle idle with zero lingering animations', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(() => {
    window.replay = {
      B: [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Check logs' } },
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Inspecting log files' } },
        { sessionUpdate: 'tool_call', toolCallId: 't1', name: 'read_file', title: 'app.log', status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Logs look healthy.' } },
      ],
    };
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  const fold = page.locator('.tui-turn-process').first();
  const body = fold.locator('> .tty-fold');
  await body.waitFor({ state: 'attached' });
  assert.equal(await body.getAttribute('data-phase'), 'closed');

  // Open: transitions through opening -> open and rotates chevron.
  await fold.locator('.turn-process-toggle').click();
  assert.equal(await body.getAttribute('data-phase'), 'opening');
  await page.waitForFunction(() => document.querySelector('.tui-turn-process > .tty-fold')?.dataset.phase === 'open');
  assert.equal(await fold.locator('.tui-tool').count(), 1);

  // Close: transitions through closing -> closed and detaches hidden content.
  await fold.locator('.turn-process-toggle').click();
  assert.equal(await body.getAttribute('data-phase'), 'closing');
  await page.waitForFunction(() => document.querySelector('.tui-turn-process > .tty-fold')?.dataset.phase === 'closed');
  assert.equal(await fold.locator('.tui-tool').count(), 0);
  assert.equal(await body.evaluate((el) => el.clientHeight), 0);
});
