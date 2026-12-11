const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('SettingsModal moves focus on open, enables 1-6 shortcuts, and disables rule edits until settings load', async (t) => {
  let holdNextGet = false;
  let resolveSettings;
  const postedPatches = [];
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/agy/settings', async (route) => {
        if (route.request().method() === 'GET') {
          if (holdNextGet) {
            await new Promise((r) => { resolveSettings = r; });
          }
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              settings: {
                desktopSecurity: {
                  autoExecutionPolicy: 'proceed-in-sandbox',
                  terminalSandbox: true,
                  nonWorkspaceFileAccessPolicy: 'ask',
                  configured: true,
                },
                allowNonWorkspaceAccess: false,
                queuedMessages: 'next-invocation',
                verboseSteps: true,
                notifications: true,
                keepComputerAwake: false,
                autoCheckUpdates: true,
                workspaces: ['/tmp/ws'],
                allowList: ['command(pytest)'],
                denyList: [],
                trustedWorkspaces: [],
                projectNotes: {},
                plugins: [],
              },
            }),
          });
          return;
        }
        postedPatches.push(route.request().postDataJSON());
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            settings: {
              desktopSecurity: {
                autoExecutionPolicy: 'proceed-in-sandbox',
                terminalSandbox: true,
                nonWorkspaceFileAccessPolicy: 'ask',
                configured: true,
              },
              allowNonWorkspaceAccess: false,
              queuedMessages: 'next-invocation',
              verboseSteps: true,
              notifications: true,
              keepComputerAwake: false,
              autoCheckUpdates: true,
              workspaces: ['/tmp/ws'],
              allowList: ['command(pytest)', 'command(npm test)'],
              denyList: [],
              trustedWorkspaces: [],
              projectNotes: {},
              plugins: [],
            },
          }),
        });
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.focus();

  // Hold the SettingsModal's GET /api/agy/settings request and open via Meta+,
  holdNextGet = true;
  await page.keyboard.press('Meta+,');
  await page.locator('.settings-modal').waitFor();
  await page.waitForFunction(() => {
    const modal = document.querySelector('.settings-modal');
    return modal && (document.activeElement === modal || modal.contains(document.activeElement));
  });

  // Press '3' to switch to Permissions section — must NOT type into hidden InputDock
  await page.keyboard.press('3');
  await page.locator('.settings-pane-kicker').filter({ hasText: '03' }).waitFor();
  assert.equal(await input.inputValue(), '', 'shortcut 3 must not leak into hidden InputDock');

  // While initial GET is still pending, rule inputs/buttons must be disabled
  const allowInput = page.getByRole('textbox', { name: 'Add command allowlist rule' });
  assert.equal(await allowInput.isDisabled(), true, 'allowlist input must be disabled while loading');

  // Resolve initial settings GET
  resolveSettings();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Add command allowlist rule"]')?.disabled);
  await page.locator('.settings-list-text').filter({ hasText: 'command(pytest)' }).waitFor();

  // Adding a rule preserves existing server rules
  await allowInput.fill('command(npm test)');
  await allowInput.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.settings-list-text').length >= 2);
  assert.deepEqual(postedPatches[0]?.allowList, ['command(pytest)', 'command(npm test)']);

  // Escape closes SettingsModal and restores focus to InputDock
  await page.keyboard.press('Escape');
  await page.locator('.settings-modal').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.dock-textarea')), true);
});

test('ThinkingBlock reveals lines continuously during rapid streaming without timer starvation', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Fast stream test');
  await input.press('Enter');
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'prompt'));

  // Push 24 chunks every 10ms (faster than the 16-42ms reveal interval)
  await page.evaluate(async () => {
    for (let i = 1; i <= 24; i++) {
      window.emit({
        type: 'session_update',
        params: {
          sessionId: 'A',
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: `Thought line ${i}: checking invariant ${i}.\n` },
          },
        },
      });
      await new Promise((r) => setTimeout(r, 10));
    }
  });

  // Still streaming: must already have revealed multiple lines (not stuck on line 1)
  const revealedText = await page.locator('.thinking-content').innerText();
  const revealedLines = revealedText.trim().split('\n').filter(Boolean);
  assert.ok(revealedLines.length >= 4, `expected >= 4 revealed lines during fast stream, got ${revealedLines.length}`);
});

test('SwarmBoardModal moves focus on open, handles stale-filter reopen, and opens images above the modal', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/workspace/image?**', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#3fe8ff"/></svg>',
        })
      );
    },
  });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const swarm = {
    swarmId: 'swarm-ui-audit',
    title: 'UI Audit Swarm',
    createdAt: '2026-12-11T20:00:00Z',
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
        lastReadSeq: 2,
        waitSince: 2,
      },
      {
        name: 'reviewer',
        conversationId: 'worker-rev',
        role: 'worker',
        state: 'waiting',
        phase: 'RUNNING',
        wakeMode: 'mentions',
        model: 'gemini-3.5-pro',
        workspaceMode: 'inherit',
        killed: false,
        lastReadSeq: 2,
        waitSince: 2,
      },
    ],
    posts: [
      {
        seq: 1,
        agent: 'coordinator',
        text: 'Initial diagram:\n\n![Swarm plot](diagram.svg)',
        time: '2026-12-11 20:01:00',
        kind: 'brief',
        mentions: [],
      },
      {
        seq: 2,
        agent: 'reviewer',
        text: 'Review notes from reviewer only.',
        time: '2026-12-11 20:02:00',
        kind: 'post',
        mentions: ['reviewer'],
      },
    ],
    counts: { totalMembers: 2, working: 0, waiting: 2, stopped: 0, killed: 0, totalPosts: 2 },
  };

  await page.waitForFunction(() =>
    window.messages.some((m) => m.type === 'watch_swarm' && m.sessionId === 'A')
  );
  await page.evaluate((s) => window.emit({ type: 'swarm_state', sessionId: 'A', swarm: s }), swarm);
  await page.locator('.swarm-status-strip').waitFor();

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.focus();

  // Open board via Alt+S — focus must move into modal so 'k' navigates instead of typing in InputDock
  await page.keyboard.press('Alt+s');
  await page.locator('.swarm-board-modal').waitFor();
  await page.waitForFunction(() => {
    const modal = document.querySelector('.swarm-board-modal');
    return modal && (document.activeElement === modal || modal.contains(document.activeElement));
  });
  await page.keyboard.press('k');
  assert.equal(await input.inputValue(), '', 'k shortcut must not leak into hidden InputDock');
  assert.equal(
    await page.locator('.swarm-feed-row[data-selected="true"]').getAttribute('data-post-seq'),
    '1'
  );

  // Apply filter to @reviewer (excludes post #1), close board
  await page.locator('.swarm-roster-item-main').filter({ hasText: '@reviewer' }).click();
  assert.equal(await page.locator('.swarm-feed-row').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('.swarm-board-modal').waitFor({ state: 'hidden' });

  // Reopen board targeting post #1 via Swarm side panel post click — filter must reset and #1 must stay selected
  await page.locator('.status-swarm-btn').click();
  await page.locator('.swarm-side-post').filter({ hasText: '#1' }).click();
  await page.locator('.swarm-board-modal').waitFor();
  await page.waitForFunction(
    () => document.querySelector('.swarm-feed-row[data-selected="true"]')?.getAttribute('data-post-seq') === '1'
  );
  assert.equal(await page.locator('.swarm-feed-row').count(), 2);

  // Click image inside Swarm Board reader -> ImageLightbox opens with higher z-index than board
  await page.locator('.swarm-reader-markdown .chat-image-button').click();
  await page.locator('.lightbox-backdrop').waitFor();
  const zOrder = await page.evaluate(() => ({
    board: Number(getComputedStyle(document.querySelector('.swarm-board-backdrop')).zIndex),
    lightbox: Number(getComputedStyle(document.querySelector('.lightbox-backdrop')).zIndex),
  }));
  assert.ok(zOrder.lightbox > zOrder.board, `expected lightbox z-index (${zOrder.lightbox}) > board (${zOrder.board})`);

  // Pressing Escape closes Lightbox first while keeping Swarm Board open
  await page.keyboard.press('Escape');
  await page.locator('.lightbox-backdrop').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.swarm-board-modal').isVisible(), true);
});

test('InputDock preserves newline before @mention, dismisses mention menu on Escape without cancelling, and restores draft', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/workspace/files?**', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            files: [{ path: '/tmp/ws/src/app.ts', relativePath: 'src/app.ts', name: 'app.ts', size: 120 }],
          }),
        })
      );
    },
  });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('First sent prompt');
  await input.press('Enter');
  await page.locator('.app-shell[data-streaming="true"]').waitFor();

  // Type newline + @app while streaming
  await input.fill('line1\n@app');
  await page.getByRole('listbox', { name: 'Workspace files' }).waitFor();

  // Escape dismisses FileMentionMenu without sending cancel to ACP
  await input.press('Escape');
  await page.getByRole('listbox', { name: 'Workspace files' }).waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.messages.some((m) => m.type === 'cancel')), false);

  // Trigger mention again and select with Tab — leading \n must be preserved
  await input.fill('line1\n@ap');
  await page.getByRole('option').first().waitFor();
  await input.press('Tab');
  assert.equal(await input.inputValue(), 'line1\n@src/app.ts ');

  // Prompt history draft preservation: ArrowUp from unsent draft, ArrowDown restores draft
  await input.fill('unsent draft');
  await input.evaluate((el) => el.setSelectionRange(0, 0));
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), 'First sent prompt');
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), 'unsent draft');
});

test('Transcript near-bottom jump clears on scroll to bottom and jump button stays inside viewport', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  await page.evaluate(() => {
    window.replay = {
      B: Array.from({ length: 24 }, (_, i) => [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: `Prompt ${i + 1}` } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Answer ${i + 1}\n\n` + 'Detail line.\n\n'.repeat(4) } },
      ]).flat(),
    };
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item .session-item-main').filter({ hasText: 'Conversation B' }).click();
  await page.locator('.tui-user-turn').filter({ hasText: 'Prompt 24' }).waitFor();

  // Jump to second-to-last prompt (still visible at bottom)
  const nav = page.getByRole('navigation', { name: 'Prompt navigation' });
  await nav.getByRole('button', { name: /^Prompt 23:/ }).click();
  const jumpBtn = page.getByRole('button', { name: /LATEST/ });
  await jumpBtn.waitFor();

  // Verify jump button is inside .transcript-viewport and does not overlap .tui-dock-wrapper
  const rects = await page.evaluate(() => ({
    btn: document.querySelector('.jump-bottom-btn').getBoundingClientRect(),
    dock: document.querySelector('.tui-dock-wrapper').getBoundingClientRect(),
    insideViewport: Boolean(document.querySelector('.transcript-viewport .jump-bottom-btn')),
  }));
  assert.equal(rects.insideViewport, true);
  assert.ok(rects.btn.bottom <= rects.dock.top + 1, 'jump button must stay above InputDock');

  // Scroll back to bottom via wheel -> jumpAnchor must clear and jumpBtn must disappear
  const box = await page.locator('.transcript-scroll').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 1800);
  await jumpBtn.waitFor({ state: 'hidden' });
});

test('GitPanel shows amend button on clean tree and guards Cmd+Enter on clean tree', async (t) => {
  const commits = [];
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.route('**/api/git/status?**', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ isGitRepo: true, branch: 'main', headSha: 'abc1234', staged: [], unstaged: [] }),
        })
      );
      await p.route('**/api/git/branches?**', (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ branches: [] }) })
      );
      await p.route('**/api/git/log?**', (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ commits: [] }) })
      );
      await p.route('**/api/git/stashes?**', (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ stashes: [] }) })
      );
      await p.route('**/api/git/commit', async (route) => {
        commits.push(route.request().postDataJSON());
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, sha: 'def5678', subject: 'Reworded commit' }),
        });
      });
    },
  });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  // Open Git Workbench via Ctrl+R
  await page.keyboard.press('Control+r');
  const msgInput = page.getByRole('textbox', { name: 'Git commit message' });
  await msgInput.waitFor();

  // Clean tree + amend OFF: Cmd+Enter must NOT commit
  await msgInput.fill('Should not commit on clean tree');
  await msgInput.press('Meta+Enter');
  await page.waitForTimeout(100);
  assert.equal(commits.length, 0, 'Cmd+Enter on clean tree without amend must not fire commit');

  // Toggle amend ON: 'amend commit' button appears and Cmd+Enter works
  await page.getByRole('button', { name: 'amend', exact: true }).click();
  await page.getByRole('button', { name: 'amend commit' }).waitFor();
  await msgInput.press('Meta+Enter');
  await page.waitForFunction(() => document.querySelector('.turn-diff-feedback')?.textContent?.includes('def5678'));
  assert.equal(commits.length, 1);
  assert.equal(commits[0].amend, true);
  assert.equal(commits[0].stageAll, false);
});

test('PlanTracker preserves manual collapse across subsequent live plan updates', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'remember_session' && m.sessionId === 'A'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Plan manual toggle test');
  await input.press('Enter');

  const emitPlan = (entries) =>
    page.evaluate(
      (entries) =>
        window.emit({
          type: 'session_update',
          params: { sessionId: 'A', update: { sessionUpdate: 'plan', entries } },
        }),
      entries
    );

  await emitPlan([
    { content: 'Step 1', status: 'completed' },
    { content: 'Step 2', status: 'in_progress' },
    { content: 'Step 3', status: 'pending' },
  ]);

  const live = page.locator('.tui-plan-bar[data-live="true"]');
  await live.locator('summary').waitFor();
  assert.equal(await live.evaluate((el) => el.open), true);

  // Manually collapse live plan
  await live.locator('summary').click();
  assert.equal(await live.evaluate((el) => el.open), false);

  // Next in-progress update must NOT force it back open
  await emitPlan([
    { content: 'Step 1', status: 'completed' },
    { content: 'Step 2', status: 'completed' },
    { content: 'Step 3', status: 'in_progress' },
  ]);
  await live.locator('summary').filter({ hasText: '2/3' }).waitFor();
  assert.equal(await live.evaluate((el) => el.open), false, 'manual collapse must survive plan updates');
});
