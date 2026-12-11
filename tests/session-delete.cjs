const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('sidebar delete button confirms inline, deletes inactive or active sessions, and falls back cleanly', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.fixtureSessions = [
          { sessionId: 'A', title: 'Conversation A', cwd: '/fixture', updatedAt: '2026-12-07T06:00:00Z' },
          { sessionId: 'B', title: 'Conversation B', cwd: '/fixture', updatedAt: '2026-12-07T05:50:00Z' },
        ];
        let nextSeq = 1;
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.fixtureSessions });
            return true;
          }
          if (msg.type === 'session_new') {
            const sessionId = nextSeq++ === 1 ? 'A' : `fresh-${nextSeq}`;
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId } });
            return true;
          }
          if (msg.type === 'delete_session') {
            window.fixtureSessions = window.fixtureSessions.filter((s) => s.sessionId !== msg.sessionId);
            respond({ type: 'session_deleted', sessionId: msg.sessionId });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  // 1. Hover Conversation B, click × -> shows inline del? / no confirmation without deleting yet
  await expandWorkspace(page, '/fixture');
  const rowB = page.locator('.session-item').filter({ hasText: 'Conversation B' });
  await rowB.hover();
  await rowB.getByRole('button', { name: 'Delete Conversation B' }).click();
  await rowB.getByRole('button', { name: 'Confirm delete Conversation B' }).waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.messages.some((m) => m.type === 'delete_session')), false);

  // Clicking "no" cancels confirmation cleanly
  await rowB.getByRole('button', { name: 'Cancel delete' }).click();
  assert.equal(await rowB.getByRole('button', { name: 'Confirm delete Conversation B' }).count(), 0);
  assert.equal(await page.evaluate(() => window.messages.some((m) => m.type === 'delete_session')), false);

  // 2. Confirm delete on inactive Conversation B -> removes B while leaving active A untouched
  await rowB.hover();
  await rowB.getByRole('button', { name: 'Delete Conversation B' }).click();
  await rowB.getByRole('button', { name: 'Confirm delete Conversation B' }).click();
  await rowB.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.session-item').count(), 1);
  assert.equal(
    await page.locator('.session-item[data-active="true"] .session-item-title').textContent(),
    'Conversation A',
  );

  // 3. Confirm delete on the active (and last) session A -> removes A and creates a fresh session in /fixture
  const rowA = page.locator('.session-item').filter({ hasText: 'Conversation A' });
  await rowA.hover();
  await rowA.getByRole('button', { name: 'Delete Conversation A' }).click();
  await rowA.getByRole('button', { name: 'Confirm delete Conversation A' }).click();
  await rowA.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.messages.filter((m) => m.type === 'session_new').length === 2);
});

test('a stale session_list response after deletion cannot resurrect a deleted session', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        const staleSessions = [
          { sessionId: 'A', title: 'Conversation A', cwd: '/fixture', updatedAt: '2026-12-07T06:00:00Z' },
          { sessionId: 'B', title: 'Conversation B', cwd: '/fixture', updatedAt: '2026-12-07T05:50:00Z' },
        ];
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            // Deliberately keep returning stale cached B even after delete_session.
            respond({ type: 'session_list', sessions: staleSessions, lastUsedSessions: { '/fixture': 'B' } });
            return true;
          }
          if (msg.type === 'session_new') {
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: 'A' } });
            return true;
          }
          if (msg.type === 'delete_session') {
            respond({ type: 'session_deleted', sessionId: msg.sessionId });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  await expandWorkspace(page, '/fixture');
  const rowB = page.locator('.session-item').filter({ hasText: 'Conversation B' });
  await rowB.hover();
  await rowB.getByRole('button', { name: 'Delete Conversation B' }).click();
  await rowB.getByRole('button', { name: 'Confirm delete Conversation B' }).click();
  await rowB.waitFor({ state: 'detached' });

  // Wait for the post-delete session_list round-trip and confirm B does not reappear.
  await page.waitForFunction(() => window.messages.filter((m) => m.type === 'session_list').length >= 2);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.session-item').filter({ hasText: 'Conversation B' }).count(), 0);
  assert.equal(await page.locator('.session-item').count(), 1);
});
