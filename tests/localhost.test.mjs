// Run with node --import tsx --test tests/*.test.mjs.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import http from 'node:http';
import { WebSocket } from 'ws';
import { AcpBridge } from '../server/acp-bridge.ts';
import { startAgyServer } from '../server/index.ts';
import { createStandaloneWorkspaceDir } from '../server/workspace-api.ts';

function handshake(url, headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws', { headers });
    ws.once('open', () => {
      ws.close();
      resolve(101);
    });
    ws.once('unexpected-response', (request, response) => {
      response.resume();
      resolve(response.statusCode);
      request.destroy();
    });
    ws.on('error', reject);
  });
}

test('desktop health and WS use the same launch credential, host, and origin checks', async (t) => {
  const server = await startAgyServer({ port: 0, authToken: 'fixture-token' });
  t.after(() => server.stop());
  const cookie = 'agy_session=fixture-token';
  for (const [headers, expected] of [
    [{}, 401],
    [{ Cookie: 'agy_session=wrong' }, 401],
    [{ Cookie: cookie, Origin: 'https://example.invalid' }, 403],
    [{ Cookie: cookie, Origin: 'http://localhost:5173' }, 403],
    [{ Cookie: cookie, Host: 'unexpected.invalid' }, 403],
    [{ Cookie: cookie, Origin: server.url }, 200],
  ]) {
    const status = await new Promise((resolve, reject) => {
      http.get(server.url + '/api/health', { headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, expected);
    assert.equal(await handshake(server.url, headers), expected === 200 ? 101 : expected);
  }
  const login = await fetch(server.url + '/api/auth/login', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ methodId: 'not-an-auth-method' }),
  });
  assert.equal(login.status, 400);
});

test('the standalone server permits the Vite origin without an Electron cookie', async (t) => {
  const server = await startAgyServer({ port: 0 });
  t.after(() => server.stop());
  const headers = { Origin: 'http://localhost:5173' };
  assert.equal((await fetch(server.url + '/api/health', { headers })).status, 200);
  assert.equal(await handshake(server.url, headers), 101);
});

test('empty authToken never bypasses authentication, unknown /api/* returns JSON 404, and missing optional fonts return 204', async (t) => {
  const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-dist-test-'));
  t.after(() => fs.rm(distDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(distDir, 'index.html'), '<!doctype html><html><body>app</body></html>');

  // Empty authToken must reject unauthenticated HTTP & WS requests with 401
  const emptyAuthServer = await startAgyServer({ port: 0, authToken: '', distDir });
  t.after(() => emptyAuthServer.stop());
  assert.equal((await fetch(emptyAuthServer.url + '/api/health')).status, 401);
  assert.equal((await fetch(emptyAuthServer.url + '/api/health', { headers: { Cookie: 'agy_session=' } })).status, 401);
  assert.equal(await handshake(emptyAuthServer.url, {}), 401);

  // Unknown /api/* returns JSON 404 rather than 200 index.html
  const openServer = await startAgyServer({ port: 0, distDir });
  t.after(() => openServer.stop());
  const missingApi = await fetch(openServer.url + '/api/does-not-exist');
  assert.equal(missingApi.status, 404);
  assert.deepEqual(await missingApi.json(), { ok: false, error: 'Not found' });

  // Unknown font id returns 404; known optional font returns 200 (if installed) or 204 (if missing)
  assert.equal((await fetch(openServer.url + '/api/fonts/unknown.ttf')).status, 404);
  const mapleStatus = (await fetch(openServer.url + '/api/fonts/maple-normal-regular.ttf')).status;
  assert.ok(mapleStatus === 200 || mapleStatus === 204, `expected 200 or 204, got ${mapleStatus}`);
});

test('WS broadcasts turn lifecycle events to all clients, rejects / or protected cwd, and ignores untrusted msg.cwd on delete_session', async (t) => {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-ws-broadcast-'));
  t.after(() => fs.rm(tmpHome, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => tmpHome);

  const projectDir = path.join(tmpHome, 'proj');
  await fs.mkdir(projectDir, { recursive: true });
  const standaloneVictim = await createStandaloneWorkspaceDir();
  await fs.writeFile(path.join(standaloneVictim, 'keep.txt'), 'do not delete');

  t.mock.method(AcpBridge.prototype, 'ensureStarted', async () => {});
  t.mock.method(AcpBridge.prototype, 'request', async (method, params) => {
    if (method === 'session/prompt') return { stopReason: 'end_turn' };
    if (method === 'session/list') return { sessions: [] };
    if (method === 'session/close') return {};
    return { sessionId: params?.sessionId || 's-1' };
  });

  const server = await startAgyServer({ port: 0, defaultCwd: projectDir });
  t.after(() => server.stop());

  const wsUrl = server.url.replace('http:', 'ws:') + '/ws';
  const ws1 = new WebSocket(wsUrl);
  const ws2 = new WebSocket(wsUrl);
  await Promise.all([once(ws1, 'open'), once(ws2, 'open')]);
  t.after(() => {
    ws1.close();
    ws2.close();
  });

  const msgs1 = [];
  const msgs2 = [];
  ws1.on('message', (data) => msgs1.push(JSON.parse(String(data))));
  ws2.on('message', (data) => msgs2.push(JSON.parse(String(data))));

  const waitForMsg = async (arr, pred, timeoutMs = 2000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = arr.find(pred);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Timed out waiting for WS message');
  };

  // Both ws1 and ws2 receive turn_started and turn_finished when ws1 sends a prompt
  ws1.send(JSON.stringify({ type: 'prompt', sessionId: 's-1', prompt: [{ type: 'text', text: 'hello' }], reqId: 'p1' }));
  await waitForMsg(msgs2, (m) => m.type === 'turn_started' && m.sessionId === 's-1');
  await waitForMsg(msgs2, (m) => m.type === 'turn_finished' && m.sessionId === 's-1');

  // Both receive turn_cancelled
  ws1.send(JSON.stringify({ type: 'cancel', sessionId: 's-1', reqId: 'c1' }));
  await waitForMsg(msgs2, (m) => m.type === 'turn_cancelled' && m.sessionId === 's-1');

  // session_new rejects filesystem root /
  ws1.send(JSON.stringify({ type: 'session_new', cwd: '/', reqId: 'bad-root' }));
  const rootErr = await waitForMsg(msgs1, (m) => m.type === 'error' && m.reqId === 'bad-root');
  assert.match(rootErr.message, /outside the permitted workspace/i);

  // delete_session with untrusted msg.cwd pointing at another standalone workspace must NOT delete it
  ws1.send(JSON.stringify({ type: 'delete_session', sessionId: 'nonexistent-sess', cwd: standaloneVictim, reqId: 'del-1' }));
  await waitForMsg(msgs1, (m) => (m.type === 'session_deleted' || m.type === 'error') && m.reqId === 'del-1');
  assert.equal(await fs.readFile(path.join(standaloneVictim, 'keep.txt'), 'utf8'), 'do not delete');
});
