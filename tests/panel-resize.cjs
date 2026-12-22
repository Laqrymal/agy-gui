const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

async function dragHandle(page, selector, dx, dy) {
  const handle = page.locator(selector);
  await handle.waitFor({ state: 'visible' });
  const box = await handle.boundingBox();
  assert.ok(box, `handle ${selector} must have a bounding box`);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 6 });
  await page.mouse.up();
}

test('all panel boundaries resize smoothly by dragging, persist across reload, and reset on double-click', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/agy/settings', async (route) => {
        await route.fulfill({
          json: {
            ok: true,
            settings: {
              workspaces: ['/ws-1', '/ws-2', '/ws-3', '/ws-4', '/ws-5', '/ws-6'],
            },
          },
        });
      });
      await p.addInitScript(() => {
        window.fixtureStandaloneRoot = '/fixture-standalone';
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({
              type: 'session_list',
              sessions: [
                { sessionId: 'A', title: 'Workspace Chat 1', cwd: '/ws-1', updatedAt: new Date().toISOString() },
                { sessionId: 'B', title: 'Workspace Chat 2', cwd: '/ws-2', updatedAt: new Date().toISOString() },
                { sessionId: 'S1', title: 'Standalone Chat 1', cwd: '/fixture-standalone/chat-1', updatedAt: new Date().toISOString() },
                { sessionId: 'S2', title: 'Standalone Chat 2', cwd: '/fixture-standalone/chat-2', updatedAt: new Date().toISOString() },
              ],
            });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const sidebar = page.locator('#sessions-sidebar');
  const inspector = page.locator('#inspector-sidebar');
  const standalonePane = page.locator('.sidebar-standalone-pane');
  const textarea = page.locator('.dock-textarea');

  const initialSidebarW = Math.round((await sidebar.boundingBox()).width);
  const initialInspectorW = Math.round((await inspector.boundingBox()).width);
  assert.equal(initialSidebarW, 204, 'Default global left sidebar width should be 204px');
  assert.equal(initialInspectorW, 268, 'Default global right inspector width should be 268px');
  const initialStandaloneH = Math.round((await standalonePane.boundingBox()).height);
  const initialComposerH = Math.round((await textarea.boundingBox()).height);

  // 1. Drag left sidebar wider by +80px
  await dragHandle(page, '.pane-resize-handle[data-edge="sidebar"]', 80, 0);
  const nextSidebarW = Math.round((await sidebar.boundingBox()).width);
  assert.ok(nextSidebarW >= initialSidebarW + 65 && nextSidebarW <= initialSidebarW + 95,
    `expected sidebar width ~${initialSidebarW + 80}, got ${nextSidebarW}`);

  // 2. Drag right inspector wider by dragging left -90px
  await dragHandle(page, '.pane-resize-handle[data-edge="inspector"]', -90, 0);
  const nextInspectorW = Math.round((await inspector.boundingBox()).width);
  assert.ok(nextInspectorW >= initialInspectorW + 75 && nextInspectorW <= initialInspectorW + 105,
    `expected inspector width ~${initialInspectorW + 90}, got ${nextInspectorW}`);

  // 3. Drag standalone pane taller by dragging up -50px
  const beforeStandaloneH = Math.round((await standalonePane.boundingBox()).height);
  await dragHandle(page, '.pane-resize-handle[data-edge="standalone"]', 0, -50);
  const nextStandaloneH = Math.round((await standalonePane.boundingBox()).height);
  assert.ok(nextStandaloneH >= beforeStandaloneH + 35 && nextStandaloneH <= beforeStandaloneH + 65,
    `expected standalone height ~${beforeStandaloneH + 50}, got ${nextStandaloneH}`);

  // 4. Drag prompt composer taller by dragging up -90px
  await dragHandle(page, '.pane-resize-handle[data-edge="composer"]', 0, -90);
  const nextComposerH = Math.round((await textarea.boundingBox()).height);
  assert.ok(nextComposerH >= initialComposerH + 70 && nextComposerH <= initialComposerH + 110,
    `expected composer height ~${initialComposerH + 90}, got ${nextComposerH}`);

  // Verify persistence in localStorage across reload
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('agy.panelLayout.v1') || '{}'));
  assert.equal(stored.sidebarWidth, nextSidebarW);
  assert.equal(stored.inspectorWidth, nextInspectorW);
  assert.equal(stored.standaloneHeight, nextStandaloneH);
  assert.equal(stored.composerHeight, nextComposerH);

  // Double-click resets each boundary back to default
  await page.locator('.pane-resize-handle[data-edge="sidebar"]').dblclick();
  await page.locator('.pane-resize-handle[data-edge="inspector"]').dblclick();
  await page.locator('.pane-resize-handle[data-edge="standalone"]').dblclick();
  await page.locator('.pane-resize-handle[data-edge="composer"]').dblclick();

  assert.equal(Math.round((await sidebar.boundingBox()).width), initialSidebarW);
  assert.equal(Math.round((await inspector.boundingBox()).width), initialInspectorW);
  assert.equal(Math.round((await standalonePane.boundingBox()).height), initialStandaloneH);
  assert.equal(Math.round((await textarea.boundingBox()).height), initialComposerH);

  // Verify inspector subbar close button and usage quota header fit cleanly at default 268px width
  await page.locator('.mini-meter-line').first().click();
  await page.locator('.inspector-tabs button', { hasText: 'usage' }).click();
  const inspCheck = await page.evaluate(() => {
    const insp = document.querySelector('#inspector-sidebar');
    const ir = insp.getBoundingClientRect();
    const close = document.querySelector('.inspector-subbar > .quiet-link');
    const cr = close.getBoundingClientRect();
    const refresh = document.querySelector('.inspector-quota-refresh');
    const rr = refresh.getBoundingClientRect();
    const title = document.querySelector('.inspector-quota-title');
    const tr = title.getBoundingClientRect();
    return {
      overflow: insp.scrollWidth - insp.clientWidth,
      closeClip: cr.right - ir.right,
      refreshH: rr.height,
      titleH: tr.height,
    };
  });
  assert.ok(inspCheck.overflow <= 1, `Inspector should not overflow horizontally at 268px, got +${inspCheck.overflow}px`);
  assert.ok(inspCheck.closeClip <= 0, `Inspector [×] button clipped past right edge by ${inspCheck.closeClip}px`);
  assert.ok(inspCheck.refreshH <= 26, `Quota refresh button should stay single-line, got height ${inspCheck.refreshH}px`);
  assert.ok(inspCheck.titleH <= 22, `Quota title should stay single-line, got height ${inspCheck.titleH}px`);
});
