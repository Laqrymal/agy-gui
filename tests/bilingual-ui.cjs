const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('bilingual UI switches between English and Chinese across all themes, persists, and localizes native menus', {
  skip: !process.env.AGY_TEST_ELECTRON,
}, async (t) => {
  let app;
  let appearance = {};
  const settings = {
    desktopSecurity: {
      autoExecutionPolicy: 'proceed-in-sandbox',
      terminalSandbox: null,
      nonWorkspaceFileAccessPolicy: 'ask',
      configured: false,
    },
    allowNonWorkspaceAccess: false,
    queuedMessages: 'send-immediately',
    verboseSteps: true,
    notifications: true,
    keepComputerAwake: false,
    autoCheckUpdates: true,
    workspaces: ['/workspace/demo'],
    allowList: [],
    denyList: [],
    trustedWorkspaces: [],
    projectNotes: {},
    plugins: [],
  };

  const desktopAppDir = process.env.AGY_RENDERER_DIR
    ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR))
    : path.resolve('.');

  const page = await openRenderer(t, {
    desktopAppDir,
    prepare: async (p) => {
      await p.route('**/api/agy/settings', async (route) => {
        if (route.request().method() === 'POST') {
          appearance = { ...appearance, ...route.request().postDataJSON().appearance };
        }
        await route.fulfill({ json: { ok: true, settings: { ...settings, appearance } } });
      });
    },
    onElectron: async (instance) => {
      app = instance;
      await app.evaluate(({ Menu }) => {
        global.lastMenuLabels = [];
        global.popupCount = 0;
        Menu.prototype.popup = function () {
          global.lastMenuLabels = this.items.filter((i) => i.type !== 'separator').map((i) => i.label);
          global.popupCount++;
        };
      });
    },
  });

  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  // 1. Defaults to English
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-locale')), 'en');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.match(await page.locator('.sidebar-new-link').innerText(), /\+ new chat/i);

  // 2. Switch to Chinese in Settings -> General
  await page.locator('.sidebar-settings-btn').click();
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/agy/settings') && r.request().postDataJSON().appearance?.language === 'zh',
  );
  await page.getByRole('button', { name: '中文', exact: true }).click();
  await saved;
  assert.equal(appearance.language, 'zh');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-locale')), 'zh');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');
  await page.keyboard.press('Escape');

  // Verify Chinese sidebar & welcome labels while keeping AGY logo English
  assert.equal((await page.locator('.sidebar-new-link').innerText()).trim(), '+ 新建对话');
  assert.equal((await page.locator('.sidebar-add-ws-btn').innerText()).trim(), '+ 工作区');
  assert.equal((await page.locator('.sidebar-settings-btn span').first().innerText()).trim(), '设置');

  // Verify slim-sidebar layout has zero clipping/overflow in Chinese across Amber, Paper, and ARASAKA
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  for (const [cmd, expectedTheme] of [
    ['/theme amber', 'obsidian-amber'],
    ['/theme paper', 'chalkboard-light'],
    ['/theme arasaka', 'arasaka'],
  ]) {
    await input.fill(cmd);
    await input.press('Enter');
    await page.waitForFunction((th) => document.documentElement.getAttribute('data-theme') === th, expectedTheme);
    const layout = await page.evaluate(() => {
      const sb = document.querySelector('#sessions-sidebar');
      const btn1 = document.querySelector('.sidebar-new-link').getBoundingClientRect();
      const btn2 = document.querySelector('.sidebar-add-ws-btn').getBoundingClientRect();
      return {
        overflow: sb.scrollWidth - sb.clientWidth,
        btn1H: btn1.height,
        btn2H: btn2.height,
        brand: document.querySelector('.arasaka-wordmark')?.textContent ?? null,
      };
    });
    assert.ok(layout.overflow <= 1, `${expectedTheme}: sidebar overflowed in Chinese (+${layout.overflow}px)`);
    assert.ok(layout.btn1H <= 32 && layout.btn2H <= 32, `${expectedTheme}: sidebar action buttons wrapped in Chinese`);
    if (expectedTheme === 'arasaka') {
      assert.equal(layout.brand, 'ARASAKA', 'ARASAKA logo must stay English in Chinese mode');
    }
  }

  // 3. Verify native macOS/Electron right-click context menu switches to Chinese
  await page.evaluate(() =>
    window.emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '[官网](https://example.org)' } },
      },
    }),
  );
  await page.getByRole('link', { name: '官网', exact: true }).click({ button: 'right' });
  for (let i = 0; i < 60; i++) {
    if ((await app.evaluate(() => global.popupCount)) >= 1) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.deepEqual(await app.evaluate(() => global.lastMenuLabels), ['在浏览器中打开', '拷贝链接', '拷贝链接文字']);

  // 4. Persists across reload even when localStorage is cleared
  await page.evaluate(() => localStorage.removeItem('agy.appearance'));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.getAttribute('data-locale') === 'zh');
  assert.equal((await page.locator('.sidebar-new-link').innerText()).trim(), '+ 新建对话');

  // 5. Switch back to English via /lang en
  const inputAfter = page.getByRole('textbox', { name: 'Prompt input' });
  await inputAfter.fill('/lang en');
  await inputAfter.press('Enter');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-locale') === 'en');
  assert.match(await page.locator('.sidebar-new-link').innerText(), /\+ new chat/i);
});
