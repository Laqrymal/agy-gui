const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('a workspace click before history arrives cannot misroute a prompt or override a later click', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    localStorage.setItem('agy.workspaces', JSON.stringify(['/project', '/second']));
    window.handleFixtureRequest = (msg, respond) => {
      if (msg.type !== 'session_list') return false;
      window.releaseHistory = () => respond({ type: 'session_list', sessions: [
        { cwd: '/project', sessionId: 'saved', title: 'Pinned conversation' },
        { cwd: '/second', sessionId: 'next', title: 'Second conversation' },
      ] });
      return true;
    };
  }) });
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session') && !!releaseHistory);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Keep this draft');
  await page.locator('.ws-item-main').filter({ hasText: 'project' }).click();
  await input.press('Enter');
  await page.locator('.ws-item-main').filter({ hasText: 'fixture' }).click();
  await page.evaluate(() => releaseHistory());
  await page.waitForFunction(() => messages.some(m => m.type === 'session_load' && m.sessionId === 'next'));
  assert.match(await page.locator('.topbar-cwd').getAttribute('title'), /\/fixture /);
  assert.equal(await page.locator('.dock-inline-actions [role=status]').count(), 0);
  assert.equal(await input.inputValue(), 'Keep this draft');
  assert.equal(await page.evaluate(() => messages.filter(m => m.type === 'prompt').length), 0);
});

test('preload restores one saved chat per pin, serially, without selecting it or duplicating a click', async t => {
  const page = await openRenderer(t, {
    prepare: p => p.addInitScript(() => {
      localStorage.setItem('agy.workspaces', JSON.stringify(['/beta/', '/empty', '/missing', '/gamma']));
      const chat = (cwd, sessionId, day) => ({
        cwd, sessionId, title: sessionId, updatedAt: '2026-12-0' + day + 'T12:00:00Z',
      });
      const sessions = [chat('/beta', 'beta-newer', 3), chat('/beta', 'beta-chosen', 1),
        chat('/elsewhere', 'unpinned', 4), chat('/gamma', 'gamma-older', 1),
        chat('/gamma/', 'gamma-recent', 3), chat('/missing', 'unavailable', 2)];
      window.loads = [];
      window.finishLoad = (failed = false) => {
        const { msg, respond } = loads.shift();
        if (failed) return respond({ type: 'error', action: 'session_load', message: 'Unavailable fixture' });
        emit({ type: 'session_update', params: { sessionId: msg.sessionId, update: {
          sessionUpdate: 'agent_message_chunk', content: { text: 'Transcript for ' + msg.sessionId },
        } } });
        respond({ type: 'session_loaded', sessionId: msg.sessionId, cwd: msg.cwd, result: {} });
      };
      window.handleFixtureRequest = (msg, respond) => {
        if (msg.type === 'session_list') {
          respond({ type: 'session_list', sessions, lastUsedSessions: { '/beta': 'beta-chosen', '/gamma': 'deleted' } });
          return true;
        }
        if (msg.type !== 'session_load') return false;
        loads.push({ msg, respond });
        return true;
      };
    }),
  });
  const waitLoad = id => page.waitForFunction(id => loads.some(r => r.msg.sessionId === id), id, { timeout: 3500 });
  const workspace = name => page.locator('.ws-item-main').filter({ hasText: name });
  const requests = () => page.evaluate(() => messages.filter(m => ['session_new', 'session_load', 'prompt'].includes(m.type))
    .map(m => [m.type, m.sessionId ?? m.cwd]));
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await waitLoad('beta-chosen');
  await input.fill('Do not send this draft');
  // A history refresh while the first replay is held must not start another load.
  await page.evaluate(() => handleFixtureRequest({ type: 'session_list' }, emit));
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.deepEqual(await requests(), [['session_new', '/fixture'], ['session_load', 'beta-chosen']]);
  assert.match(await page.locator('.topbar-cwd').getAttribute('title'), /\/fixture /);
  assert.equal(await page.locator('.dock-inline-actions [role=status]').count(), 0);
  await expandWorkspace(page, '/beta');
  await page.locator('.session-item').filter({ hasText: 'beta-chosen' }).click();
  await page.locator('.session-item').filter({ hasText: 'beta-chosen' }).click();
  assert.deepEqual(await requests(), [['session_new', '/fixture'], ['session_load', 'beta-chosen']]);
  await page.evaluate(() => finishLoad());
  await page.getByText('Transcript for beta-chosen', { exact: true }).waitFor();
  await waitLoad('unavailable');
  await page.evaluate(() => finishLoad(true));
  await waitLoad('gamma-recent');
  await page.evaluate(() => finishLoad());
  assert.equal(await page.getByText('Unavailable fixture', { exact: true }).count(), 0);
  await page.getByText('Transcript for beta-chosen', { exact: true }).waitFor();
  assert.ok(!await page.evaluate(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'gamma-recent')));
  await expandWorkspace(page, '/gamma');
  await page.locator('.session-item').filter({ hasText: 'gamma-recent' }).click();
  await page.getByText('Transcript for gamma-recent', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Do not send this draft');
  assert.deepEqual(await requests(), [
    ['session_new', '/fixture'], ['session_load', 'beta-chosen'], ['session_load', 'unavailable'], ['session_load', 'gamma-recent'],
  ]);
  assert.ok((await page.evaluate(() => messages.filter(m => m.type === 'remember_session').map(m => m.sessionId)))
    .includes('beta-chosen'), 'persist the chat actually selected by the user');
});
