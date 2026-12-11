const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { chromium, _electron } = require('playwright');

async function openRenderer(t, { reducedMotion = 'reduce', rendererDir, prepare, desktopAppDir, onElectron, origin = 'http://fixture.test' } = {}) {
  let page;
  if (process.env.AGY_TEST_ELECTRON) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-render-test-'));
    const args = [path.join(__dirname, 'electron-renderer-host.cjs'), '--user-data-dir=' + profile];
    if (desktopAppDir) args.push('--agy-test-app-dir=' + desktopAppDir, '--agy-test-origin=' + origin);
    const app = await _electron.launch({ executablePath: require('electron'), args });
    t.after(async () => { try { await app.close(); } finally { fs.rmSync(profile, { recursive: true, force: true }); } });
    page = await app.firstWindow();
    if (onElectron) await onElectron(app);
    await page.emulateMedia({ reducedMotion });
  } else {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    t.after(() => browser.close());
    page = await browser.newPage({ viewport: { width: 1440, height: 860 }, reducedMotion });
  }
  page.setDefaultTimeout(5000);
  const dir = path.resolve(rendererDir || process.env.AGY_RENDERER_DIR || 'dist');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/fonts/')) {
      const weight = /^\/api\/fonts\/maple-normal-(regular|medium|semibold|bold|italic)\.ttf$/.exec(url.pathname)?.[1];
      const names = { regular: 'Regular', medium: 'Medium', semibold: 'SemiBold', bold: 'Bold', italic: 'Italic' };
      const file = weight && path.join(os.homedir(), 'Library/Fonts', 'MapleMonoNormal-' + names[weight] + '.ttf');
      return file && fs.existsSync(file) ? route.fulfill({ path: file, contentType: 'font/ttf' }) : route.fulfill({ status: 404 });
    }
    if (url.pathname.startsWith('/api/')) {
      const data = url.pathname.endsWith('/auth/status') ? { authenticated: true } : { ok: true, groups: [] };
      return route.fulfill({ json: data });
    }
    const file = path.join(dir, url.pathname === '/' ? 'index.html' : url.pathname);
    return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
  });
  await page.addInitScript(() => {
    sessionStorage.setItem('agy.booted', '1');
    window.agyDesktop ??= { isDesktop: true, platform: 'darwin' };
    window.messages = [];
    window.WebSocket = class {
      static OPEN = 1;
      readyState = 0;
      constructor() {
        window.emit = (event) => this.onmessage?.({ data: JSON.stringify(event) });
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
          window.emit({
            type: 'hello',
            defaultCwd: '/fixture',
            standaloneRoot: window.fixtureStandaloneRoot || '/fixture-standalone',
          });
        }, 1);
      }
      send(raw) {
        const msg = JSON.parse(raw);
        window.messages.push(msg);
        const respond = (event) => queueMicrotask(() => window.emit({ reqId: msg.reqId, ...event }));
        if (window.handleFixtureRequest?.(msg, respond)) return;
        if (msg.type === 'init_acp') respond({ type: 'acp_status', ready: true });
        if (msg.type === 'session_list') respond({ type: 'session_list', sessions: ['A', 'B'].map(sessionId =>
          ({ sessionId, title: 'Conversation ' + sessionId, cwd: '/fixture' })) });
        if (msg.type === 'session_new') respond({ type: 'session_created', cwd: msg.cwd, result: { sessionId: 'A' } });
        if (msg.type === 'session_load') queueMicrotask(() => {
          for (const update of window.replay?.[msg.sessionId] ?? [])
            window.emit({ type: 'session_update', params: { sessionId: msg.sessionId, update } });
          respond({ type: 'session_loaded', sessionId: msg.sessionId, result: {} });
        });
        if (msg.type === 'prompt') respond({ type: 'turn_started', sessionId: msg.sessionId });
        if (msg.type === 'permission_response') respond({ ...msg, type: 'permission_resolved', kind: 'allow_once' });
      }
      close() { this.readyState = 3; this.onclose?.(); }
    };
  });
  if (prepare) await prepare(page);
  await page.goto(origin + '/');
  return page;
}

async function expandWorkspace(page, cwd = '/fixture') {
  const group = page.locator(`.ws-group[data-workspace-path="${cwd}"]`);
  await group.waitFor({ state: 'visible' });
  await page.waitForFunction(
    (path) => {
      const el = document.querySelector(`.ws-group[data-workspace-path="${path}"] .ws-item-main`);
      return Boolean(el && el.hasAttribute('aria-expanded'));
    },
    cwd,
  );
  if ((await group.getAttribute('data-expanded')) !== 'true') {
    await group.locator('.ws-item-main').click();
  }
}

module.exports = { openRenderer, expandWorkspace };
