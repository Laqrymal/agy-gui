const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('standalone chats live in their own sidebar area with isolated per-chat directories', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.fixtureStandaloneRoot = '/fixture-standalone';
        window.fixtureSessions = [
          { sessionId: 'ws-1', title: 'Workspace Chat 1', cwd: '/fixture', updatedAt: '2026-12-07T06:00:00Z' },
          {
            sessionId: 'st-1',
            title: 'Standalone Idea 1',
            cwd: '/fixture-standalone/20261207-000001-aaaa1111',
            updatedAt: '2026-12-07T05:55:00Z',
          },
        ];
        let standaloneSeq = 1;
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.fixtureSessions });
            return true;
          }
          if (msg.type === 'session_new') {
            if (msg.standalone) {
              standaloneSeq += 1;
              const sessionId = `st-${standaloneSeq}`;
              const cwd = `/fixture-standalone/20261207-00000${standaloneSeq}-bbbb222${standaloneSeq}`;
              respond({ type: 'session_created', cwd, standalone: true, result: { sessionId } });
              return true;
            }
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: 'ws-1' } });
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
  await expandWorkspace(page, '/fixture');

  const wsList = page.locator('.sidebar-workspace-sessions-list .session-item');
  const standaloneList = page.locator('.sidebar-standalone-list .session-item');

  // 1. Workspace sessions and standalone sessions are cleanly separated; standalone folders never pollute workspaces
  assert.deepEqual(await wsList.locator('.session-item-title').allTextContents(), ['Workspace Chat 1']);
  assert.deepEqual(await standaloneList.locator('.session-item-title').allTextContents(), ['Standalone Idea 1']);
  assert.equal(await page.locator('.ws-item').count(), 1);
  assert.equal(await page.locator('.ws-item[data-active="true"]').count(), 1);

  // 2. Clicking "+ new chat" creates an isolated standalone chat and activates it in the standalone area
  await page.locator('.sidebar-new-link').click();
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new' && m.standalone === true));

  // TopBar & WelcomeBanner show clean standalone label (not raw hidden path) and no project workspace is active
  await page.waitForFunction(() => document.querySelector('.topbar-cwd-text')?.textContent === 'standalone (isolated)');
  assert.equal(await page.locator('.ws-item').count(), 1);
  assert.equal(await page.locator('.ws-item[data-active="true"]').count(), 0);
  assert.equal(await standaloneList.count(), 2);
  assert.equal(
    await page.locator('.sidebar-standalone-list .session-item[data-active="true"] .session-item-title').textContent(),
    'New chat',
  );

  // Workspace sessions list still shows the last workspace's sessions cleanly
  assert.deepEqual(await wsList.locator('.session-item-title').allTextContents(), ['Workspace Chat 1']);

  // 3. Clicking the existing standalone chat loads it, and deleting it sends its isolated cwd and falls back to standalone
  const st1Row = standaloneList.filter({ hasText: 'Standalone Idea 1' });
  await st1Row.click();
  await page.waitForFunction(() =>
    document.querySelector('.sidebar-standalone-list .session-item[data-active="true"]')?.textContent?.includes('Standalone Idea 1'),
  );
  await st1Row.hover();
  await st1Row.getByRole('button', { name: 'Delete Standalone Idea 1' }).click();
  await st1Row.getByRole('button', { name: 'Confirm delete Standalone Idea 1' }).click();
  await st1Row.waitFor({ state: 'detached' });

  const deleteMsg = await page.evaluate(() => window.messages.find((m) => m.type === 'delete_session'));
  assert.equal(deleteMsg.sessionId, 'st-1');
  assert.equal(deleteMsg.cwd, '/fixture-standalone/20261207-000001-aaaa1111');
  // Fallback when no persisted standalone chats remain creates a fresh standalone chat
  await page.waitForFunction(() =>
    window.messages.filter((m) => m.type === 'session_new' && m.standalone === true).length === 2,
  );
});
