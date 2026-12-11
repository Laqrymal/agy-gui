import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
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

test('closeSession releases active sessions best-effort and markSessionDeleted hides stale cached summaries', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  const calls = [];
  t.mock.method(bridge, 'request', async (method, params) => {
    calls.push([method, params]);
    if (method === 'session/close') {
      if (params.sessionId === 'fail-close') throw new Error('close unsupported');
      return {};
    }
    if (method === 'session/list') {
      return {
        sessions: [
          { sessionId: 'deleted-1', title: 'Stale Ghost', cwd: '/fixture', updatedAt: '2026-12-11T00:00:00Z' },
          { sessionId: 'alive-1', title: 'Alive Chat', cwd: '/fixture', updatedAt: '2026-12-11T00:01:00Z' },
        ],
      };
    }
    return { sessionId: params.sessionId };
  });

  await bridge.closeSession('deleted-1');
  await bridge.closeSession('fail-close'); // must not throw
  assert.deepEqual(calls[0], ['session/close', { sessionId: 'deleted-1' }]);

  bridge.markSessionDeleted('deleted-1');
  assert.equal(bridge.isSessionDeleted('deleted-1'), true);
  assert.equal(bridge.isSessionDeleted('alive-1'), false);

  const listed = await bridge.listSessions();
  assert.deepEqual(listed.sessions.map(s => s.sessionId), ['alive-1']);

  await assert.rejects(() => bridge.loadSession('deleted-1', '/fixture'), /deleted/i);
  await assert.rejects(() => bridge.forkSession('deleted-1', '/fixture'), /deleted/i);

  bridge.unmarkSessionDeleted('deleted-1');
  assert.equal(bridge.isSessionDeleted('deleted-1'), false);
  const forked = await bridge.forkSession('deleted-1', '/fixture');
  assert.equal(forked.sessionId, 'deleted-1');
});

test('cancelTurn tolerates dead stdin and sendPrompt clears dangling pendingPermissions on settle', async t => {
  const bridge = new AcpBridge();
  t.mock.method(bridge, 'ensureStarted', async () => {});
  const cancelled = [];
  bridge.on('permission_cancelled', (ev) => cancelled.push(ev));

  // Inject a pending permission and simulate dead stdin
  const fakeProc = { stdin: { writable: false, write() { throw new Error('EPIPE'); } } };
  bridge['proc'] = fakeProc;
  bridge['initialized'] = true;
  bridge['pendingPermissions'].set('perm-1', {
    rpcId: 99,
    sessionId: 'sess-x',
    toolCall: {},
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
  });

  // cancelTurn must not throw when stdin is unwritable
  assert.doesNotThrow(() => bridge.cancelTurn('sess-x'));
  assert.equal(bridge.getPermissionSession('perm-1'), undefined);
  assert.deepEqual(cancelled, [{ requestId: 'perm-1', sessionId: 'sess-x' }]);

  // sendPrompt must clear leftover pendingPermissions when settling
  bridge['pendingPermissions'].set('perm-2', {
    rpcId: 100,
    sessionId: 'sess-y',
    toolCall: {},
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
  });
  t.mock.method(bridge, 'request', async () => ({ stopReason: 'end_turn' }));
  await bridge.sendPrompt('sess-y', [{ type: 'text', text: 'hi' }]);
  assert.equal(bridge.getPermissionSession('perm-2'), undefined);
});

test('fs/read_text_file supports line/limit and rejects directories; fs/write_text_file rejects missing content', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-fs-'));
  try {
    const sample = path.join(tmpDir, 'sample.txt');
    await fs.writeFile(sample, 'line1\nline2\nline3\nline4\n');

    const bridge = new AcpBridge();
    const replies = [];
    const fakeProc = {
      stdin: {
        writable: true,
        write(chunk) {
          replies.push(JSON.parse(String(chunk)));
          return true;
        },
      },
    };
    bridge['proc'] = fakeProc;

    await bridge['handleAgentRequest'](fakeProc, 1, 'fs/read_text_file', { path: sample, line: 2, limit: 2 });
    assert.deepEqual(replies.at(-1), { jsonrpc: '2.0', id: 1, result: { content: 'line2\nline3' } });

    await bridge['handleAgentRequest'](fakeProc, 2, 'fs/read_text_file', { path: tmpDir });
    assert.equal(replies.at(-1).id, 2);
    assert.match(replies.at(-1).error.message, /not a regular file/i);

    await bridge['handleAgentRequest'](fakeProc, 3, 'fs/write_text_file', { path: sample });
    assert.equal(replies.at(-1).id, 3);
    assert.match(replies.at(-1).error.message, /non-string/i);
    // Original file was NOT truncated!
    assert.equal(await fs.readFile(sample, 'utf8'), 'line1\nline2\nline3\nline4\n');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('stderr Language server exited with error tears down AcpBridge, rejects pending RPCs, emits sessionsInvalidated once, and restarts cleanly', async (t) => {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-fake-home-'));
  const tmpBin = path.join(tmpHome, '.local', 'bin');
  t.mock.method(os, 'homedir', () => tmpHome);
  try {
    await fs.mkdir(tmpBin, { recursive: true });
    const fakeAgy = path.join(tmpBin, 'agy');
    const script = `#!${process.execPath}
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentInfo: { name: 'fake', version: '1' }, authMethods: [] } }) + '\\n');
    return;
  }
  if (msg.method === 'session/prompt') {
    // Emit language server fatal error on stderr without exiting immediately
    process.stderr.write('ERROR: Language server exited with error\\n');
    return;
  }
  if (msg.method === 'session/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessions: [] } }) + '\\n');
  }
});
`;
    await fs.writeFile(fakeAgy, script, { mode: 0o755 });

    const bridge = new AcpBridge();
    const statuses = [];
    bridge.on('status', (s) => statuses.push(s));

    try {
      await bridge.ensureStarted();
      bridge.markSessionDeleted('ghost-1');
      assert.equal(bridge.isSessionDeleted('ghost-1'), true);

      // In-flight session/prompt must reject when stderr emits the language server crash marker
      await assert.rejects(
        () => bridge.sendPrompt('s-crash', [{ type: 'text', text: 'boom' }]),
        /Language server exited with error/
      );

      // Wait briefly so any duplicate exit event would have fired if not idempotent
      await new Promise((r) => setTimeout(r, 150));

      const invalidations = statuses.filter((s) => s.sessionsInvalidated === true);
      assert.equal(invalidations.length, 1);
      assert.equal(invalidations[0].ready, false);
      assert.equal(bridge.isSessionDeleted('ghost-1'), false);

      // Next ensureStarted() must cleanly restart a working child
      await bridge.ensureStarted();
      const listed = await bridge.listSessions();
      assert.deepEqual(listed, { sessions: [] });
    } finally {
      await bridge.disposeAsync();
    }
  } finally {
    await fs.rm(tmpHome, { recursive: true, force: true });
  }
});
