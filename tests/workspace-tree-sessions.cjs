const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('workspace sessions start folded by default, toggle on clicking the whole strip, and paginate 5 at a time with Show more', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.localStorage.setItem('agy.workspaces', JSON.stringify(['/fixture', '/alpha', '/empty']));
        const base = Date.parse('2026-12-12T02:00:00Z');
        const alphaSessions = Array.from({ length: 12 }, (_, idx) => ({
          sessionId: `a-${idx + 1}`,
          title: `Alpha Session ${idx + 1}`,
          cwd: '/alpha',
          updatedAt: new Date(base - idx * 60_000).toISOString(),
        }));
        const fixtureSessions = [
          { sessionId: 'f-1', title: 'Fixture One', cwd: '/fixture', updatedAt: new Date(base).toISOString() },
          { sessionId: 'f-2', title: 'Fixture Two', cwd: '/fixture', updatedAt: new Date(base - 60_000).toISOString() },
        ];
        window.fixtureSessions = [...fixtureSessions, ...alphaSessions];
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.fixtureSessions });
            return true;
          }
          if (msg.type === 'session_new') {
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: msg.cwd === '/fixture' ? 'f-1' : 'new-1' } });
            return true;
          }
          if (msg.type === 'session_load') {
            respond({ type: 'session_loaded', sessionId: msg.sessionId, cwd: msg.cwd, result: {} });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => document.querySelectorAll('.ws-group').length === 3);

  // 1. No separate sessions panel exists; ALL workspaces start folded by default
  assert.equal(await page.locator('.sidebar-sessions-pane').count(), 0);
  const fixtureGroup = page.locator('.ws-group[data-workspace-path="/fixture"]');
  const alphaGroup = page.locator('.ws-group[data-workspace-path="/alpha"]');
  const emptyGroup = page.locator('.ws-group[data-workspace-path="/empty"]');

  assert.equal(await page.locator('.ws-sessions-list').count(), 0, 'all workspaces must start folded by default');
  assert.equal(await fixtureGroup.getAttribute('data-expanded'), 'false');
  assert.equal(await alphaGroup.getAttribute('data-expanded'), 'false');

  // 2. Clicking anywhere on the workspace strip expands/folds it (without needing to hit only the arrow)
  await fixtureGroup.locator('.ws-item-name').click();
  assert.deepEqual(
    await fixtureGroup.locator('.session-item-title').allTextContents(),
    ['Fixture One', 'Fixture Two'],
  );
  assert.equal(await fixtureGroup.locator('.ws-show-more-btn').count(), 0, '<= 5 sessions must not show Show more');

  // Clicking the strip again folds it back
  await fixtureGroup.locator('.ws-item-name').click();
  assert.equal(await fixtureGroup.locator('.ws-sessions-list').count(), 0);

  // 3. Clicking /alpha strip expands it without switching away from /fixture, showing 5 sessions + "Show more +7"
  await alphaGroup.locator('.ws-item-name').click();
  assert.equal(await fixtureGroup.getAttribute('data-active'), 'true', 'expanding another workspace does not switch active workspace');
  assert.equal(await alphaGroup.locator('.session-item').count(), 5);
  assert.deepEqual(await alphaGroup.locator('.session-item-title').allTextContents(), [
    'Alpha Session 1',
    'Alpha Session 2',
    'Alpha Session 3',
    'Alpha Session 4',
    'Alpha Session 5',
  ]);
  const showMore = alphaGroup.locator('.ws-show-more-btn');
  await showMore.waitFor({ state: 'visible' });
  assert.match(await showMore.textContent(), /Show more.*\+7/);

  // Clicking Show more reveals the next 5 (10 total) with "+2" remaining and "Show less"
  await showMore.click();
  assert.equal(await alphaGroup.locator('.session-item').count(), 10);
  assert.match(await showMore.textContent(), /Show more.*\+2/);
  const showLess = alphaGroup.locator('.ws-show-less-btn');
  await showLess.waitFor({ state: 'visible' });

  // Clicking Show more again reveals the remaining 2 (all 12) and hides Show more
  await showMore.click();
  assert.equal(await alphaGroup.locator('.session-item').count(), 12);
  assert.equal(await showMore.count(), 0);

  // Clicking Show less folds back to 5
  await showLess.click();
  assert.equal(await alphaGroup.locator('.session-item').count(), 5);
  assert.equal(await showMore.count(), 1);
  assert.equal(await showLess.count(), 0);

  // Clicking the count on the /alpha strip folds /alpha back
  await alphaGroup.locator('.ws-item-count').click();
  assert.equal(await alphaGroup.locator('.ws-sessions-list').count(), 0);

  // 4. Filter search reveals matching session even inside a folded workspace
  const filterInput = page.getByRole('textbox', { name: 'Filter sessions' });
  await filterInput.fill('Alpha Session 11');
  assert.deepEqual(
    await alphaGroup.locator('.session-item-title').allTextContents(),
    ['Alpha Session 11'],
  );
  assert.equal(await fixtureGroup.count(), 0, 'non-matching workspaces are hidden while filtering');

  // Clearing filter restores folded state and shows all workspaces again
  await filterInput.fill('');
  assert.equal(await fixtureGroup.count(), 1);
  assert.equal(await alphaGroup.locator('.ws-sessions-list').count(), 0);

  // 5. Clicking an empty workspace switches to it directly
  assert.equal(await emptyGroup.locator('.ws-sessions-list').count(), 0);
  await emptyGroup.locator('.ws-item-name').click();
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new' && m.cwd === '/empty'));
});

test('workspace tree fold plays aperture open/close motion under full motion and aligns counts flush-right with session timestamps', async (t) => {
  const page = await openRenderer(t, {
    reducedMotion: 'no-preference',
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.localStorage.setItem('agy.workspaces', JSON.stringify(['/fixture', '/alpha']));
        const now = Date.now();
        window.fixtureSessions = [
          { sessionId: 'f-1', title: 'Fixture One', cwd: '/fixture', updatedAt: new Date(now - 5 * 60_000).toISOString() },
          { sessionId: 'a-1', title: 'Alpha One', cwd: '/alpha', updatedAt: new Date(now - 10 * 60_000).toISOString() },
          { sessionId: 'a-2', title: 'Alpha Two', cwd: '/alpha', updatedAt: new Date(now - 20 * 60_000).toISOString() },
        ];
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({ type: 'session_list', sessions: window.fixtureSessions });
            return true;
          }
          if (msg.type === 'session_new') {
            respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: 'f-1' } });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => document.querySelectorAll('.ws-group').length === 2);
  const alphaGroup = page.locator('.ws-group[data-workspace-path="/alpha"]');
  const alphaFold = alphaGroup.locator('.ws-fold');

  assert.equal(await alphaFold.getAttribute('data-phase'), 'closed');
  await alphaGroup.locator('.ws-item-name').click();
  await page.waitForFunction(() => {
    const phase = document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-fold')?.getAttribute('data-phase');
    return phase === 'opening' || phase === 'open';
  });
  await page.waitForFunction(
    () => document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-fold')?.getAttribute('data-phase') === 'open',
  );

  // Move pointer away so idle alignment is measured cleanly (no hover actions unfurled)
  await page.mouse.move(700, 300);
  await page.waitForTimeout(200);
  const alignment = await page.evaluate(() => {
    const countRect = document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-item-count')?.getBoundingClientRect();
    const timeRect = document.querySelector('.ws-group[data-workspace-path="/alpha"] .session-item-time')?.getBoundingClientRect();
    const chevronRect = document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-expand-chevron')?.getBoundingClientRect();
    const railRect = document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-tree-rail')?.getBoundingClientRect();
    return {
      countRight: countRect?.right ?? null,
      timeRight: timeRect?.right ?? null,
      chevronCenterX: chevronRect ? chevronRect.left + chevronRect.width / 2 : null,
      railCenterX: railRect ? railRect.left + railRect.width / 2 : null,
    };
  });
  assert.ok(alignment.countRight !== null && alignment.timeRight !== null);
  assert.ok(
    Math.abs(alignment.countRight - alignment.timeRight) <= 2,
    `expected workspace count right (${alignment.countRight}) aligned flush with timestamp right (${alignment.timeRight})`,
  );
  assert.ok(
    Math.abs(alignment.chevronCenterX - alignment.railCenterX) <= 1.5,
    `expected tree rail X (${alignment.railCenterX}) centered under chevron X (${alignment.chevronCenterX})`,
  );

  // Close plays closing phase and settles back to closed with sessions detached
  await alphaGroup.locator('.ws-item-name').click();
  await page.waitForFunction(
    () => document.querySelector('.ws-group[data-workspace-path="/alpha"] .ws-fold')?.getAttribute('data-phase') === 'closed',
  );
  assert.equal(await alphaGroup.locator('.ws-sessions-list').count(), 0);
});
