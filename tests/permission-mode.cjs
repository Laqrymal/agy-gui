const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

test('cold startup and pinned workspace restore negotiate Auto before replayed Default reaches the badge', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    localStorage.setItem('agy.workspaces', JSON.stringify(['/fixture', '/pinned']));
    const config = currentValue => [{ id: 'mode', name: 'Mode', type: 'select', currentValue,
      options: ['default', 'auto'].map(value => ({ name: value, value })) }];
    window.handleFixtureRequest = (msg, reply) => {
      if (msg.type === 'session_list') {
        reply({ type: 'session_list', sessions: [
          { sessionId: 'A', title: 'Saved launch chat', cwd: '/fixture' },
          { sessionId: 'B', title: 'Saved pinned chat', cwd: '/pinned' },
        ] });
      } else if (msg.type === 'session_load') {
        emit({ type: 'session_update', params: { sessionId: msg.sessionId, update: {
          sessionUpdate: 'config_option_update', configOptions: config('default'),
        } } });
        reply({ type: 'session_loaded', sessionId: msg.sessionId,
          result: { configOptions: config(msg.useStartupMode ? 'auto' : 'default') } });
      } else if (msg.type === 'set_config') {
        reply({ type: 'config_updated', sessionId: msg.sessionId, result: { configOptions: config(msg.value) } });
      } else return false;
      return true;
    };
  }) });
  await page.waitForFunction(() => messages.some(m => m.type === 'remember_session' && m.sessionId === 'A'));
  const badge = mode => page.locator('.app-shell[data-mode="' + mode + '"] .status-mode-btn');
  await badge('auto').waitFor();
  await badge('auto').click();
  await badge('default').waitFor();
  await page.waitForFunction(() => messages.some(m => m.type === 'session_load' && m.sessionId === 'B'));
  await page.locator('.ws-item-main').filter({ hasText: 'pinned' }).click();
  await badge('auto').waitFor();
  await page.locator('.ws-item-main').filter({ hasText: 'fixture' }).click();
  await badge('default').waitFor();
  assert.deepEqual(await page.evaluate(() => messages.filter(m => m.type === 'session_load')
    .map(m => [m.sessionId, m.useStartupMode])), [['A', true], ['B', true]]);
});

test('fresh, manually changed and resumed modes show the agent selection and its color', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    const configOptions = currentValue => [{
      id: 'mode', name: 'Mode', type: 'select', currentValue,
      options: ['default', 'auto'].map(value => ({ value, name: value })),
    }];
    window.handleFixtureRequest = (msg, reply) => {
      if (msg.type === 'session_new') {
        emit({ type: 'session_update', params: { sessionId: 'A', update: {
          sessionUpdate: 'config_option_update', configOptions: configOptions('default'),
        } } });
        reply({ type: 'session_created', result: { sessionId: 'A', configOptions: configOptions('auto') } });
      } else if (msg.type === 'session_load' || msg.type === 'set_config') {
        reply({ type: msg.type === 'session_load' ? 'session_loaded' : 'config_updated', sessionId: msg.sessionId,
          result: { configOptions: configOptions(msg.value || 'default') } });
      } else return false;
      return true;
    };
  }) });
  const status = page.locator('.status-mode-btn');
  const check = async (mode, color) => {
    await page.locator('.app-shell[data-mode="' + mode + '"] .status-mode-btn').waitFor();
    await page.mouse.move(600, 55); // The button uses inverse video while hovered.
    assert.match(await status.innerText(), new RegExp(mode, 'i'));
    assert.equal(await status.evaluate(el => getComputedStyle(el).color), color);
  };
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await check('auto', 'rgb(232, 132, 76)');
  await status.click();
  await check('default', 'rgb(74, 222, 128)');
  await status.click();
  await check('auto', 'rgb(232, 132, 76)');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await check('default', 'rgb(74, 222, 128)');
  assert.deepEqual(await page.evaluate(() => messages.filter(m => m.type === 'set_config').map(m => [m.sessionId,m.value])),
    [['A','default'],['A','auto']]);

  await page.keyboard.press('Meta+,');
  const settings = page.getByRole('dialog', { name: 'Antigravity Settings' });
  await settings.getByRole('button', { name: /agent & security/i }).click();
  const active = settings.locator('.settings-seg-btn[data-mode][data-active="true"]');
  assert.equal(await active.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(74, 222, 128)');
  await settings.getByRole('button', { name: 'auto', exact: true }).click();
  await check('auto', 'rgb(232, 132, 76)');
  assert.equal(await active.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(232, 132, 76)');
});
