const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('clicking an uncached session immediately enters the CLI loading screen and transitions smoothly when loaded', async (t) => {
  const page = await openRenderer(t, {
    reducedMotion: 'no-preference',
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.heldLoads = new Map();
        window.handleFixtureRequest = (msg, respond) => {
          if (msg.type === 'session_list') {
            respond({
              type: 'session_list',
              sessions: [
                { sessionId: 'A', title: 'Current Chat A', cwd: '/fixture', updatedAt: '2026-12-07T06:00:00Z' },
                { sessionId: 'B', title: 'Heavy History B', cwd: '/fixture', updatedAt: '2026-12-07T05:50:00Z' },
                { sessionId: 'C', title: 'Another Chat C', cwd: '/fixture', updatedAt: '2026-12-07T05:40:00Z' },
              ],
            });
            return true;
          }
          if (msg.type === 'session_load') {
            window.heldLoads.set(msg.sessionId, () => {
              window.emit({
                type: 'session_update',
                params: {
                  sessionId: msg.sessionId,
                  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Loaded content for ${msg.sessionId}` } },
                },
              });
              respond({ type: 'session_loaded', sessionId: msg.sessionId, cwd: msg.cwd, result: {} });
            });
            return true;
          }
          return false;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  await expandWorkspace(page, '/fixture');

  // Click Heavy History B while its load is held -> immediately enters CLI loading canvas + sidebar indicator
  const rowB = page.locator('.session-item').filter({ hasText: 'Heavy History B' });
  await rowB.click();

  const loader = page.locator('.session-loading-screen');
  await loader.waitFor({ state: 'visible' });
  const viewportBox = await page.locator('.transcript-viewport').boundingBox();
  const loaderBox = await loader.boundingBox();
  assert.ok(Math.abs(loaderBox.x - viewportBox.x) <= 2, 'loading screen must align flush with viewport left edge');
  assert.ok(Math.abs(loaderBox.width - viewportBox.width) <= 2, 'loading screen must span full viewport width');
  assert.match(await loader.textContent(), /ATTACH SESSION/);
  assert.match(await loader.textContent(), /Heavy History B/);
  assert.equal(await rowB.getAttribute('data-loading'), 'true');
  assert.equal((await rowB.locator('.session-loading-tag').textContent()).trim(), 'load');

  // Clicking Another Chat C while B is still loading immediately updates the loading screen to C
  const rowC = page.locator('.session-item').filter({ hasText: 'Another Chat C' });
  await rowC.click();
  await page.waitForFunction(() => document.querySelector('.session-loading-screen')?.textContent?.includes('Another Chat C'));
  assert.equal(await rowC.getAttribute('data-loading'), 'true');
  assert.equal(await rowB.getAttribute('data-loading'), null);

  // Release C's load -> loading screen clears and C's transcript appears
  await page.evaluate(() => window.heldLoads.get('C')?.());
  await loader.waitFor({ state: 'detached' });
  await page.getByText('Loaded content for C', { exact: true }).waitFor();
  assert.equal(await rowC.getAttribute('data-active'), 'true');
  assert.equal(await rowC.getAttribute('data-loading'), null);

  // Switching back to cached Current Chat A is instantaneous with zero loading screen
  await page.locator('.session-item').filter({ hasText: 'Current Chat A' }).click();
  await page.waitForFunction(() => document.querySelector('.session-item[data-active="true"]')?.textContent?.includes('Current Chat A'));
  assert.equal(await loader.count(), 0);
});
