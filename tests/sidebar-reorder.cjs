const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

async function dragRow(page, sourceLocator, targetLocator, position) {
  const srcBox = await sourceLocator.boundingBox();
  const dstBox = await targetLocator.boundingBox();
  assert.ok(srcBox && dstBox, 'expected visible source and target rows');
  const clientY = position === 'before' ? dstBox.y + 2 : dstBox.y + dstBox.height - 2;
  const clientX = dstBox.x + dstBox.width / 2;

  await page.evaluate(
    ([srcEl, dstEl, x, y]) => {
      const dt = new DataTransfer();
      srcEl.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dstEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
      dstEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
      srcEl.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    [await sourceLocator.elementHandle(), await targetLocator.elementHandle(), clientX, clientY],
  );
}

test('workspaces, workspace sessions, and standalone chats can be reordered by drag-and-drop and persist', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.localStorage.setItem('agy.workspaces', JSON.stringify(['/fixture', '/alpha', '/beta']));
        window.fixtureStandaloneRoot = '/fixture-standalone';
        window.fixtureSessions = [
          { sessionId: 'w-1', title: 'Workspace One', cwd: '/fixture', updatedAt: '2026-12-07T06:00:00Z' },
          { sessionId: 'w-2', title: 'Workspace Two', cwd: '/fixture', updatedAt: '2026-12-07T05:50:00Z' },
          { sessionId: 'w-3', title: 'Workspace Three', cwd: '/fixture', updatedAt: '2026-12-07T05:40:00Z' },
          { sessionId: 's-1', title: 'Standalone First', cwd: '/fixture-standalone/20261207-000001-aaaa1111', updatedAt: '2026-12-07T06:00:00Z' },
          { sessionId: 's-2', title: 'Standalone Second', cwd: '/fixture-standalone/20261207-000002-bbbb2222', updatedAt: '2026-12-07T05:50:00Z' },
        ];
        window.savedSettingsPatches = [];
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (url === '/api/agy/settings' && init?.method === 'POST' && typeof init.body === 'string') {
            window.savedSettingsPatches.push(JSON.parse(init.body));
            return new Response(JSON.stringify({ ok: true, settings: {} }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return origFetch(input, init);
        };
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.fixtureSessions });
            return true;
          }
          if (msg.type === 'session_new') {
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: 'w-1' } });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => document.querySelectorAll('.ws-item').length === 3);
  await expandWorkspace(page, '/fixture');
  await page.waitForFunction(() => document.querySelectorAll('.sidebar-workspace-sessions-list .session-item').length === 3);

  // 1. Reorder workspaces: drag /beta before /fixture
  const wsNames = () => page.locator('.ws-item .ws-item-name').allTextContents();
  assert.deepEqual(await wsNames(), ['fixture', 'alpha', 'beta']);
  await dragRow(
    page,
    page.locator('.ws-item[data-workspace-path="/beta"]'),
    page.locator('.ws-item[data-workspace-path="/fixture"]'),
    'before',
  );
  assert.deepEqual(await wsNames(), ['beta', 'fixture', 'alpha']);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(window.localStorage.getItem('agy.workspaces') || '[]')),
    ['/beta', '/fixture', '/alpha'],
  );

  // 2. Reorder workspace sessions: drag Workspace Three before Workspace One
  const wsSessionTitles = () => page.locator('.sidebar-workspace-sessions-list .session-item-title').allTextContents();
  assert.deepEqual(await wsSessionTitles(), ['Workspace One', 'Workspace Two', 'Workspace Three']);
  await dragRow(
    page,
    page.locator('.sidebar-workspace-sessions-list .session-item[data-session-id="w-3"]'),
    page.locator('.sidebar-workspace-sessions-list .session-item[data-session-id="w-1"]'),
    'before',
  );
  assert.deepEqual(await wsSessionTitles(), ['Workspace Three', 'Workspace One', 'Workspace Two']);

  // 3. Reorder standalone chats: drag Standalone Second before Standalone First
  const stTitles = () => page.locator('.sidebar-standalone-list .session-item-title').allTextContents();
  assert.deepEqual(await stTitles(), ['Standalone First', 'Standalone Second']);
  await dragRow(
    page,
    page.locator('.sidebar-standalone-list .session-item[data-session-id="s-2"]'),
    page.locator('.sidebar-standalone-list .session-item[data-session-id="s-1"]'),
    'before',
  );
  assert.deepEqual(await stTitles(), ['Standalone Second', 'Standalone First']);
  // Workspace sessions order remains intact after reordering standalone chats
  assert.deepEqual(await wsSessionTitles(), ['Workspace Three', 'Workspace One', 'Workspace Two']);

  // 4. Cross-section drop (dragging a standalone chat onto a workspace session) is ignored
  await dragRow(
    page,
    page.locator('.sidebar-standalone-list .session-item[data-session-id="s-2"]'),
    page.locator('.sidebar-workspace-sessions-list .session-item[data-session-id="w-3"]'),
    'before',
  );
  assert.deepEqual(await stTitles(), ['Standalone Second', 'Standalone First']);
  assert.deepEqual(await wsSessionTitles(), ['Workspace Three', 'Workspace One', 'Workspace Two']);

  // 5. Persisted to both localStorage and /api/agy/settings without triggering file drop overlay
  assert.equal(await page.locator('.drop-overlay').count(), 0);
  const storedOrder = await page.evaluate(() => JSON.parse(window.localStorage.getItem('agy.sessionOrder.v1') || '[]'));
  assert.deepEqual(storedOrder, ['w-3', 'w-1', 'w-2', 's-2', 's-1']);
  const patches = await page.evaluate(() => window.savedSettingsPatches);
  assert.ok(patches.some((p) => Array.isArray(p.workspaces) && p.workspaces[0] === '/beta'));
  assert.ok(patches.some((p) => Array.isArray(p.sessionOrder) && p.sessionOrder[0] === 'w-3'));
});
