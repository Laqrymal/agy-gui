const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('sidebar shows blinking approval beacon on awaiting-approval sessions and folded parent workspaces', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  // 1. Start a turn in session A (workspace '/fixture' is folded by default)
  await input.fill('Run a protected command');
  await input.press('Enter');
  const req = await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId });

  const wsItem = page.locator('.ws-item[data-workspace-path="/fixture"]');
  assert.equal(await wsItem.locator('.ws-approval-light').count(), 0);

  // 2. Session A hits an approval request -> folded workspace strip immediately blinks
  await emit({
    type: 'permission_request',
    sessionId: 'A',
    requestId: 'perm-1',
    toolCall: { title: 'run_command: deploy' },
    options: [
      { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ],
  });

  await wsItem.locator('.ws-approval-light').waitFor({ state: 'visible' });
  assert.equal(await wsItem.getAttribute('data-awaiting-approval'), 'true');

  // 3. Expand workspace -> session A strip shows blinking approval badge ('ask') instead of 'run'
  //    and parent workspace beacon hands off cleanly (no double-blinking while child is visible)
  await expandWorkspace(page, '/fixture');
  const sessionA = page.locator('.session-item[data-session-id="A"]');
  await sessionA.waitFor({ state: 'visible' });
  assert.equal(await sessionA.getAttribute('data-awaiting-approval'), 'true');
  assert.equal(await sessionA.locator('.session-approval-label').count(), 1);
  assert.equal(await sessionA.locator('.session-running-label').count(), 0);
  assert.equal(await wsItem.locator('.ws-approval-light').count(), 0);

  const animName = await sessionA
    .locator('.session-approval-light')
    .evaluate((el) => getComputedStyle(el).animationName);
  assert.equal(animName, 'session-approval-blink');

  // 4. Switch to session B -> background session A still blinks awaiting approval
  const sessionB = page.locator('.session-item[data-session-id="B"]');
  await sessionB.click();
  await page.waitForFunction(
    () => document.querySelector('.session-item[data-session-id="B"]')?.getAttribute('data-active') === 'true',
  );
  assert.equal(await sessionA.getAttribute('data-awaiting-approval'), 'true');
  assert.equal(await sessionA.locator('.session-approval-light').count(), 1);

  // 5. Resolving the permission switches session A back to normal 'run' and clears workspace beacon
  await emit({
    type: 'permission_resolved',
    sessionId: 'A',
    requestId: 'perm-1',
    optionId: 'allow',
    name: 'Allow once',
    kind: 'allow_once',
  });
  await sessionA.locator('.session-running-label').waitFor({ state: 'visible' });
  assert.equal(await sessionA.getAttribute('data-awaiting-approval'), null);
  assert.equal(await sessionA.locator('.session-approval-label').count(), 0);
  assert.equal(await wsItem.locator('.ws-approval-light').count(), 0);

  // 6. Another permission followed by turn_finished clears both beacons cleanly
  await emit({
    type: 'permission_request',
    sessionId: 'A',
    requestId: 'perm-2',
    toolCall: { title: 'write_file: config.json' },
    options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }],
  });
  await sessionA.locator('.session-approval-label').waitFor({ state: 'visible' });
  await emit({
    type: 'turn_finished',
    sessionId: 'A',
    reqId,
    result: { stopReason: 'end_turn' },
  });
  await page.waitForFunction(
    () => !document.querySelector('.session-item[data-session-id="A"] .session-approval-label'),
  );
  assert.equal(await sessionA.getAttribute('data-awaiting-approval'), null);
  assert.equal(await sessionA.locator('.session-running-label').count(), 0);
  assert.equal(await wsItem.locator('.ws-approval-light').count(), 0);
});
