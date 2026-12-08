// Run with node --import tsx --test tests/*.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { WebSocket } from 'ws';
import { startAgyServer } from '../server/index.ts';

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
