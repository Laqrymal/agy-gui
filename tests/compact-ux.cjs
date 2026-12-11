const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

test('compacting process display, ctx meter states, post-compact measurement, and cancel recovery', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const update = (body) => emit({ type: 'session_update', params: { sessionId: 'A', update: body } });
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  // Seed pre-compaction context usage (455,189 / 1,048,576 = 43.4%)
  await update({ sessionUpdate: 'usage_update', used: 455_189, size: 1_048_576 });
  await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').waitFor();
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    '43.4%',
  );
  assert.equal((await page.locator('.status-ctx-link').innerText()).trim(), '43.4%');

  // 1. Send /compact (first Enter selects the /compact pill from slash menu, second submits)
  await input.fill('/compact');
  await input.press('Enter');
  await page.locator('.dock-cmd-chip').filter({ hasText: '/compact' }).waitFor();
  await input.press('Enter');
  const req1 = await page.waitForFunction(() => messages.find((m) => m.type === 'prompt'));
  const { reqId: compactReqId } = await req1.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId: compactReqId });

  const compactBlock = page.locator('.compact-block').first();
  await compactBlock.waitFor();
  assert.equal(await compactBlock.getAttribute('data-status'), 'running');
  assert.equal(await compactBlock.locator('.compact-track').count(), 1);
  assert.match(await compactBlock.innerText(), /Compacting context/i);
  assert.match(await compactBlock.innerText(), /455\.2k/i);
  assert.match(await compactBlock.innerText(), /esc to interrupt/i);

  // Generic blossom activity row is suppressed while the dedicated compacting process card is active
  assert.equal(await page.locator('.tui-activity-row').count(), 0);

  // Right-rail ctx meter & status bar reflect compacting state
  assert.equal(
    await page.locator('.mini-meter-line[data-meter="ctx"]').getAttribute('data-compacting'),
    'true',
  );
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    'cmp…',
  );
  assert.equal((await page.locator('.status-ctx-link').innerText()).trim(), 'compacting…');

  // Context drawer shows COMPACTING… and disables the compact button while running
  await page.locator('.status-ctx-link').click();
  await page.locator('.context-card[data-compacting="true"]').waitFor();
  assert.match(await page.locator('.context-card').first().innerText(), /COMPACTING…/);
  assert.equal(await page.getByRole('button', { name: /COMPACTING CONTEXT/i }).isDisabled(), true);

  // Pre-compaction usage packet from checkpoint call arrives during /compact -> still compacting
  await update({ sessionUpdate: 'usage_update', used: 456_632, size: 1_048_576 });
  assert.equal(await compactBlock.getAttribute('data-status'), 'running');

  // 2. Finish /compact -> settles to completed checkpoint receipt and resets stale ctx meter
  await emit({
    type: 'turn_finished',
    sessionId: 'A',
    reqId: compactReqId,
    result: { stopReason: 'end_turn', usage: { outputTokens: 3839 } },
  });

  await page.waitForFunction(
    () => document.querySelector('.compact-block')?.getAttribute('data-status') === 'completed',
  );
  const doneText = await compactBlock.innerText();
  assert.match(doneText, /Context compacted/);
  assert.match(doneText, /456\.6k \(43\.5%\)/);
  assert.match(doneText, /checkpoint ready/);
  assert.match(doneText, /3\.84k summary/);

  assert.equal(await page.locator('.status-ctx-link').getAttribute('data-compacted'), 'true');
  assert.equal((await page.locator('.status-ctx-link').innerText()).trim(), 'compacted');
  assert.match(await page.locator('.context-card').first().innerText(), /COMPACTED/);
  assert.match(
    await page.locator('.context-card').first().innerText(),
    /Exact token usage updates on your next message/,
  );

  // Switch inspector back to scope to check right-rail ctx meter shows 'ready'
  await page.locator('.status-ctx-link').click();
  await page.locator('.mini-meter-line[data-meter="ctx"][data-compacted="true"]').waitFor();
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    'ready',
  );

  // Late pre-compaction packet while idle does not revert the compacted meter
  await update({ sessionUpdate: 'usage_update', used: 456_632, size: 1_048_576 });
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    'ready',
  );

  // 3. Send next message -> real post-compaction usage updates meters AND backfills receipt delta
  await input.fill('Check compacted context');
  await input.press('Enter');
  const req2 = await page.waitForFunction(() => messages.filter((m) => m.type === 'prompt')[1]);
  const { reqId: nextReqId } = await req2.jsonValue();
  await update({ sessionUpdate: 'usage_update', used: 39_754, size: 1_048_576 });
  await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fresh context active.' } });
  await emit({ type: 'turn_finished', sessionId: 'A', reqId: nextReqId, result: { stopReason: 'end_turn' } });

  await page.waitForFunction(
    () => document.querySelector('.compact-block')?.getAttribute('data-measured') === 'true',
  );
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    '3.8%',
  );
  assert.equal((await page.locator('.status-ctx-link').innerText()).trim(), '3.8%');
  const measuredText = await compactBlock.innerText();
  assert.match(measuredText, /39\.8k \(3\.8%\)/);
  assert.match(measuredText, /−91%/);

  // 4. Cancelled /compact (via RUN /compact CHECKPOINT button) restores real usage and renders cancelled receipt
  await page.locator('.status-ctx-link').click();
  await page.getByRole('button', { name: /RUN \/compact CHECKPOINT/i }).click();
  const req3 = await page.waitForFunction(() => messages.filter((m) => m.type === 'prompt')[2]);
  const { reqId: cancelReqId } = await req3.jsonValue();
  await emit({ type: 'turn_finished', sessionId: 'A', reqId: cancelReqId, result: { stopReason: 'cancelled' } });

  const secondCompact = page.locator('.compact-block').nth(1);
  await secondCompact.waitFor();
  assert.equal(await secondCompact.getAttribute('data-status'), 'cancelled');
  assert.match(await secondCompact.innerText(), /Compaction cancelled/);
  await page.locator('.status-ctx-link').click();
  await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').waitFor();
  assert.equal(
    (await page.locator('.mini-meter-line[data-meter="ctx"] .mini-meter-v').innerText()).trim(),
    '3.8%',
  );
});
