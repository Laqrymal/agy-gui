const test = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

function makeQuota(pct5h, pctWk, fetchedAt = new Date().toISOString(), extra = {}) {
  return {
    ok: true,
    fetchedAt,
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'g-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: pct5h, reset_time: '2026-12-07T04:00:00Z' },
          { id: 'g-wk', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: pctWk, reset_time: '2026-12-13T00:00:00Z' },
        ],
      },
    ],
    ...extra,
  };
}

test('quota bars hydrate immediately from localStorage, live-update via WS without clicking usage, and support forced refresh', async (t) => {
  const usageRequests = [];
  const cachedQuota = makeQuota(0.92, 0.88, new Date(Date.now() - 120_000).toISOString());

  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript((stored) => {
        localStorage.setItem('agy.lastQuota.v1', JSON.stringify(stored));
      }, cachedQuota);

      await p.route('**/api/agy/usage*', async (route) => {
        const url = new URL(route.request().url());
        const isForce = url.searchParams.get('refresh') === '1';
        usageRequests.push(url.pathname + url.search);
        if (isForce) {
          await route.fulfill({ json: makeQuota(0.75, 0.80) });
          return;
        }
        // Simulate server stale-while-revalidate instant response
        await route.fulfill({
          json: makeQuota(0.92, 0.88, cachedQuota.fetchedAt, { stale: true, refreshing: true }),
        });
      });
    },
  });

  // Right-side observatory quota bars render immediately from cache
  const bar5h = page.locator('.mini-meter-line[data-quota-bucket="5h"]');
  const barWk = page.locator('.mini-meter-line[data-quota-bucket="weekly"]');
  await bar5h.waitFor({ state: 'visible' });
  await barWk.waitFor({ state: 'visible' });
  assert.equal((await bar5h.locator('.mini-meter-v').textContent()).trim(), '92%');
  assert.equal((await barWk.locator('.mini-meter-v').textContent()).trim(), '88%');

  // Server pushes a live quota_updated event (e.g. after a turn finishes) while user stays on observatory (scope)
  await page.evaluate((fresh) => {
    window.emit({ type: 'quota_refreshing', refreshing: true });
  });
  await page.waitForFunction(
    () => document.querySelector('.mini-meter-line[data-quota-bucket="5h"]')?.getAttribute('data-refreshing') === 'true',
  );

  const pushedQuota = makeQuota(0.84, 0.86);
  await page.evaluate((fresh) => {
    window.emit({ type: 'quota_updated', quota: fresh });
  }, pushedQuota);

  // Bars update live on the observatory rail without ever clicking into the usage tab
  await page.waitForFunction(
    () => document.querySelector('.mini-meter-line[data-quota-bucket="5h"] .mini-meter-v')?.textContent?.trim() === '84%',
  );
  assert.equal((await barWk.locator('.mini-meter-v').textContent()).trim(), '86%');
  assert.equal(await bar5h.getAttribute('data-refreshing'), null);

  // Clicking into the usage tab renders the already-fresh data immediately without extra fetch
  const reqCountBeforeClick = usageRequests.length;
  await bar5h.click();
  await page.waitForSelector('.tui-inspector[data-tab="usage"]');
  const usageText = await page.locator('.tui-inspector .inspector-body').textContent();
  assert.match(usageText, /84\.0%/);
  assert.match(usageText, /86\.0%/);
  assert.equal(usageRequests.length, reqCountBeforeClick, 'should not re-fetch when quota is already fresh');

  // Clicking [↻ REFRESH] triggers a forced ?refresh=1 request and updates percentages
  await page.getByRole('button', { name: /REFRESH/i }).click();
  await page.waitForFunction(
    () => document.querySelector('.tui-inspector .inspector-body')?.textContent?.includes('75.0%'),
  );
  assert.ok(usageRequests.some((r) => r.includes('refresh=1')), 'manual refresh should pass refresh=1');
});
