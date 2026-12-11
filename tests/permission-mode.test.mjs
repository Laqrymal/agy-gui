import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

const root = process.env.AGY_SERVER_TEST_ROOT;
const { AcpBridge, buildAcpSpawnArgs } = await import(root ? path.join(root, 'acp-bridge.js') : '../server/acp-bridge.ts');
const config = currentValue => [{ id: 'mode', currentValue, options: [{ value: 'auto' }, { value: 'default' }] }];

test('new sessions select Auto without changing an explicitly opened history chat or fork', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  const calls = [];
  t.mock.method(bridge, 'request', async (method, params) => {
    calls.push([method, params]);
    if (method === 'session/set_config_option') return { configOptions: config('auto') };
    return { sessionId: 'test', configOptions: config('default'), _meta: { retained: true } };
  });
  const created = await bridge.newSession('/fixture');
  assert.deepEqual(calls[1], ['session/set_config_option', { sessionId: 'test', configId: 'mode', value: 'auto' }]);
  assert.deepEqual(created, { sessionId: 'test', configOptions: config('auto'), _meta: { retained: true } });
  assert.deepEqual((await bridge.loadSession('old', '/fixture')).configOptions, config('default'));
  assert.deepEqual((await bridge.forkSession('old', '/fixture')).configOptions, config('default'));
  assert.deepEqual(calls.map(([method]) => method), ['session/new', 'session/set_config_option', 'session/load', 'session/fork']);
});

test('workspace restore replaces the CLI fallback with confirmed Auto, but keeps an active Plan', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  const calls = [];
  t.mock.method(bridge, 'request', async (method, params) => {
    calls.push([method, params]);
    if (method === 'session/load') return { configOptions: config(params.sessionId === 'planned' ? 'plan' : 'default') };
    return { configOptions: config('auto') };
  });
  const restored = await bridge.loadSession('saved', '/fixture', true);
  assert.deepEqual(restored.configOptions, config('auto'));
  assert.deepEqual(calls[1], ['session/set_config_option', { sessionId: 'saved', configId: 'mode', value: 'auto' }]);
  assert.deepEqual((await bridge.loadSession('planned', '/fixture', true)).configOptions, config('plan'));
  assert.equal(calls.length, 3);
});

test('a refused Auto request keeps the new session usable in its reported mode', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  t.mock.method(bridge, 'request', async method => {
    if (method === 'session/new') return { sessionId: 'fresh', configOptions: config('default') };
    throw new Error('Mode unavailable');
  });
  const created = await bridge.newSession('/fixture');
  assert.equal(created.sessionId, 'fresh');
  assert.deepEqual(created.configOptions, config('default'));
  assert.match(created.modeWarning, /Mode unavailable/);
});

test('recoverAutoMode quietly promotes degraded sessions once Auto is reachable and never throws on failure', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  let online = false;
  t.mock.method(bridge, 'request', async (method, params) => {
    assert.equal(method, 'session/set_config_option');
    assert.deepEqual(params, { sessionId: 'degraded-1', configId: 'mode', value: 'auto' });
    if (!online) throw new Error('loadCodeAssist: EOF');
    return { configOptions: config('auto') };
  });

  const failed = await bridge.recoverAutoMode('degraded-1');
  assert.deepEqual(failed, { ok: false });

  online = true;
  const recovered = await bridge.recoverAutoMode('degraded-1');
  assert.equal(recovered.ok, true);
  assert.deepEqual(recovered.configOptions, config('auto'));
});

test('buildAcpSpawnArgs uses fast single-process mode by default and honors process-per-session opt-in', () => {
  assert.deepEqual(buildAcpSpawnArgs({}), ['acp']);
  assert.deepEqual(buildAcpSpawnArgs({ AGY_ACP_PROCESS_PER_SESSION: '0' }), ['acp']);
  assert.deepEqual(buildAcpSpawnArgs({ AGY_ACP_PROCESS_PER_SESSION: '1' }), ['acp', '--process-per-session']);
});
