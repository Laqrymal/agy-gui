const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

function makeSwarmSnapshot({ working = true, extraPost = false, allWorkersKilled = false } = {}) {
  const posts = [
    {
      seq: 1,
      agent: 'coordinator',
      text: '@builder please implement the live swarm watcher and **verify** all tests.',
      time: '2026-12-09 04:41:17',
      kind: 'brief',
      mentions: ['builder'],
    },
    {
      seq: 2,
      agent: 'reviewer',
      text: '@coordinator checked edge cases for partial JSONL writes.',
      time: '2026-12-09 04:42:03',
      kind: 'post',
      mentions: ['coordinator'],
    },
  ];
  if (extraPost) {
    posts.push({
      seq: 3,
      agent: 'builder',
      text: '@coordinator all unit and Electron E2E checks passed:\n\n- `swarm-api.test.mjs`\n- `swarm-board.cjs`',
      time: '2026-12-09 04:45:12',
      kind: 'post',
      mentions: ['coordinator'],
    });
  }

  return {
    swarmId: 'swarm-e2e-1',
    title: 'Swarm Board Live UI',
    createdAt: '2026-12-09T04:40:00Z',
    backend: 'local',
    updatedAt: Date.now(),
    members: [
      {
        name: 'coordinator',
        conversationId: 'A',
        role: 'coordinator',
        state: 'waiting',
        phase: 'RUNNING',
        wakeMode: 'mentions',
        model: 'gemini-3.5-pro',
        workspaceMode: 'inherit',
        killed: false,
        lastReadSeq: posts.length,
        waitSince: posts.length,
      },
      {
        name: 'builder',
        conversationId: 'worker-builder-id',
        role: 'worker',
        state: allWorkersKilled ? 'killed' : working ? 'working' : 'waiting',
        phase: allWorkersKilled ? 'KILLED' : 'RUNNING',
        wakeMode: working ? 'working' : 'mentions',
        model: 'gemini-3.5-pro',
        workspaceMode: 'share',
        killed: allWorkersKilled,
        lastReadSeq: posts.length,
        waitSince: working ? 0 : posts.length,
        task: 'Implement live Swarm Board UI',
      },
      {
        name: 'reviewer',
        conversationId: 'worker-reviewer-id',
        role: 'worker',
        state: allWorkersKilled ? 'killed' : 'waiting',
        phase: allWorkersKilled ? 'KILLED' : 'RUNNING',
        wakeMode: 'mentions',
        model: 'gemini-3.5-flash',
        workspaceMode: 'inherit',
        killed: allWorkersKilled,
        lastReadSeq: 2,
        waitSince: 2,
        task: 'Audit live file watching',
      },
    ],
    posts,
    plan: {
      goalTitle: 'Ship live Swarm status board',
      goalLine: 'Display live swarm roster, threads, and board messages in AGY.',
      tasks: {
        builder: 'Implement live Swarm Board UI',
        reviewer: 'Audit live file watching',
      },
      threads: [
        {
          id: 't-ui',
          title: 'Frontend & Board',
          goal: 'Render live strip, side panel, and 3-pane board',
          tasks: ['builder', 'reviewer'],
        },
      ],
    },
    counts: {
      working: allWorkersKilled ? 0 : working ? 1 : 0,
      waiting: allWorkersKilled ? 1 : working ? 2 : 3,
      stopped: 0,
      killed: allWorkersKilled ? 2 : 0,
      totalPosts: posts.length,
    },
  };
}

test('live swarm status strip, side panel, and 3-pane board update in real time and respect filters & shortcuts', async (t) => {
  const page = await openRenderer(t);

  await page.waitForFunction(() =>
    window.messages.some((m) => m.type === 'watch_swarm' && m.sessionId === 'A')
  );

  // Initially no swarm strip or modal
  assert.equal(await page.locator('.swarm-status-strip').count(), 0);

  // Emit initial live swarm_state for session A
  await page.evaluate((snap) => {
    window.emit({ type: 'swarm_state', sessionId: 'A', swarm: snap });
  }, makeSwarmSnapshot({ working: true, extraPost: false }));

  const strip = page.locator('.swarm-status-strip');
  await strip.waitFor({ state: 'visible' });
  assert.equal(await strip.locator('.swarm-strip-dismiss').count(), 0, 'swarm strip stays persistent while swarm is active');
  assert.match(await strip.textContent(), /Swarm Board Live UI/);
  assert.match(await strip.textContent(), /1 working/);
  assert.match(await strip.textContent(), /2 posts/);

  // Open side-by-side Swarm inspector panel via [panel]
  await strip.getByRole('button', { name: '[panel]' }).click();
  const sidePanel = page.locator('.swarm-side-panel');
  await sidePanel.waitFor({ state: 'visible' });
  assert.match(await sidePanel.textContent(), /Frontend & Board/);
  assert.match(await sidePanel.textContent(), /@builder/);
  assert.match(await sidePanel.textContent(), /@reviewer/);

  // Open full-screen 3-pane board via [board ⌥S]
  await strip.getByRole('button', { name: '[board ⌥S]' }).click();
  const modal = page.locator('.swarm-board-modal');
  await modal.waitFor({ state: 'visible' });
  assert.equal(await modal.locator('.swarm-feed-row').count(), 2);
  assert.match(await modal.locator('.swarm-pane-reader').textContent(), /checked edge cases/);

  // Live update arrives while board is open -> auto-follows newest post #3 and updates working count to 0
  await page.evaluate((snap) => {
    window.emit({ type: 'swarm_state', sessionId: 'A', swarm: snap });
  }, makeSwarmSnapshot({ working: false, extraPost: true }));

  await page.waitForFunction(() => document.querySelectorAll('.swarm-feed-row').length === 3);
  assert.match(await modal.locator('.swarm-board-stats').textContent(), /0 working/);
  assert.match(await modal.locator('.swarm-pane-reader').textContent(), /all unit and Electron E2E checks passed/);

  // Click @reviewer in roster to filter posts to posts by/mentioning @reviewer
  await modal.locator('.swarm-roster-item-main', { hasText: '@reviewer' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.swarm-feed-row').length === 1);
  assert.match(await modal.locator('.swarm-feed-row').first().textContent(), /@reviewer/);

  // Clear filter
  await modal.locator('.swarm-roster-all').click();
  await page.waitForFunction(() => document.querySelectorAll('.swarm-feed-row').length === 3);

  // Close board with Escape
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });

  // Re-open with Option+S (Alt+S)
  await page.keyboard.press('Alt+s');
  await modal.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });

  // /swarm board local command opens the board without sending an ACP prompt
  const promptCountBefore = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').length);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('/swarm board');
  await input.press('Enter');
  await modal.waitFor({ state: 'visible' });
  const promptCountAfter = await page.evaluate(() => window.messages.filter((m) => m.type === 'prompt').length);
  assert.equal(promptCountAfter, promptCountBefore, '/swarm board must be handled locally');

  // When all workers are killed (swarm disabled), strip disappears automatically while archived board remains accessible
  await page.evaluate((snap) => {
    window.emit({ type: 'swarm_state', sessionId: 'A', swarm: snap });
  }, makeSwarmSnapshot({ working: false, extraPost: true, allWorkersKilled: true }));
  await page.waitForFunction(() => document.querySelectorAll('.swarm-status-strip').length === 0);
  assert.match(await page.locator('.status-swarm-btn').textContent(), /swarm:ended/);
  assert.match(await modal.locator('.swarm-ended-tag').textContent(), /ended/i);

  // When swarm disappears (e.g. switching to a non-swarm session), board closes and inspector falls back cleanly
  await page.evaluate(() => {
    window.emit({ type: 'swarm_state', sessionId: 'A', swarm: null });
  });
  await modal.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.swarm-status-strip').count(), 0);
  assert.equal(await page.locator('.tui-inspector').getAttribute('data-tab'), 'scope');
});
