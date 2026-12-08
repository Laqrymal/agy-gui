import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';

test('a restarted bridge returns the remembered choice, including chats on later history pages', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-preload-bridge-'));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => profile);
  const root = process.env.AGY_SERVER_TEST_ROOT;
  const { AcpBridge } = await import(root ? path.join(root, 'acp-bridge.js') : '../server/acp-bridge.ts');
  const { startAgyServer } = await import(root ? path.join(root, 'index.js') : '../server/index.ts');
  const chat = sessionId => ({ cwd: '/project', title: sessionId, sessionId });
  t.mock.method(AcpBridge.prototype, 'ensureStarted', async () => {});
  t.mock.method(AcpBridge.prototype, 'request', async (method, params) => {
    assert.equal(method, 'session/list', 'this test must never start a live CLI session');
    return params.cursor ? { sessions: [chat('older')] } : { sessions: [chat('newest')], nextCursor: '2' };
  });

  async function connect() {
    const server = await startAgyServer({ port: 0, defaultCwd: profile });
    const ws = new WebSocket(server.url.replace('http:', 'ws:') + '/ws');
    await once(ws, 'open');
    return { server, ws };
  }
  const first = await connect();
  try {
    first.ws.send(JSON.stringify({ type: 'remember_session', cwd: '/project', sessionId: 'older' }));
    // Wait for the first process to finish its atomic settings write before quitting.
    const settings = path.join(profile, '.gemini', 'antigravity-cli', 'gui-settings.json');
    await t.waitFor(async () => JSON.parse(await fs.readFile(settings, 'utf8')).lastUsedSessions['/project'] === 'older');
  } finally {
    await first.server.stop();
  }
  const reopened = await connect();
  try {
    const reply = once(reopened.ws, 'message');
    reopened.ws.send(JSON.stringify({ type: 'session_list', reqId: 1 }));
    const packet = JSON.parse((await reply)[0]);
    assert.equal(packet.type, 'session_list');
    assert.deepEqual(packet.lastUsedSessions, { '/project': 'older' });
    assert.deepEqual(packet.sessions.map(s => s.sessionId), ['newest', 'older']);
  } finally {
    await reopened.server.stop();
  }
});
