const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('forking a chat adds it to the sidebar immediately with a fork badge and deduplicates once persisted', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.persistedSessions = [
          { sessionId: 'A', title: 'Conversation A', cwd: '/fixture', updatedAt: '2026-12-06T12:00:00Z' },
          { sessionId: 'B', title: 'Original Physics Chat', cwd: '/fixture', updatedAt: '2026-12-06T12:05:00Z' },
        ];
        window.replay = {
          B: [
            { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Parent question' } },
            { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Parent answer' } },
          ],
        };
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.persistedSessions });
            return true;
          }
          if (msg.type === 'session_fork') {
            // Simulate ACP returning a new forked session ID before session/list includes it.
            respond({
              type: 'session_created',
              cwd: msg.cwd,
              forked: true,
              result: { sessionId: 'B-fork-1' },
            });
            return true;
          }
          return false;
        };
      });
    },
  });

  // Load Conversation B
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Original Physics Chat' }).click();
  await page.getByText('Parent answer', { exact: true }).waitFor();

  // Trigger /fork from prompt input
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('/fork');
  await input.press('Enter');

  // Forked chat appears immediately at the top of the sidebar even though session_list doesn't include it yet
  const forkedRow = page.locator('.session-item[data-forked="true"]');
  await forkedRow.waitFor({ state: 'visible' });
  assert.equal(await forkedRow.count(), 1);
  assert.equal(await forkedRow.getAttribute('data-active'), 'true');
  assert.equal((await forkedRow.locator('.session-item-title').textContent()).trim(), 'Fork · Original Physics Chat');
  assert.equal((await forkedRow.locator('.session-fork-tag').textContent()).trim(), 'fork');

  // Parent transcript was carried into the forked chat
  await page.getByText('Parent answer', { exact: true }).waitFor();

  // Switch away to parent and back to the unpersisted fork cleanly
  await page.locator('.session-item').filter({ hasText: 'Original Physics Chat' }).nth(1).click();
  await page.waitForFunction(
    () => document.querySelector('.session-item[data-forked="true"]')?.getAttribute('data-active') === 'false',
  );
  await forkedRow.click();
  await page.waitForFunction(
    () => document.querySelector('.session-item[data-forked="true"]')?.getAttribute('data-active') === 'true',
  );

  // Once ACP persists the fork in session_list, it deduplicates and keeps the fork badge
  await page.evaluate(() => {
    window.persistedSessions = [
      { sessionId: 'B-fork-1', title: 'Fork · Original Physics Chat', cwd: '/fixture', updatedAt: new Date().toISOString() },
      ...window.persistedSessions,
    ];
    window.emit({ type: 'session_list', sessions: window.persistedSessions });
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  assert.equal(await page.locator('.session-item[data-forked="true"]').count(), 1);
  assert.equal(await page.locator('.session-item').count(), 3);
});
