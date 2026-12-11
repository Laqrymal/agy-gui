const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="orange"/></svg>';
async function sendImage(page, bytes = svg) {
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(data => emit({ type: 'session_update', params: { sessionId: 'A', update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'image', name: 'Figure #1.svg', mimeType: 'image/svg+xml', data },
  } } }), Buffer.from(bytes).toString('base64'));
  const img = page.locator('.chat-image');
  await img.evaluate(el => el.decode());
  return img;
}

test('inline and enlarged images have native copy and save actions; save preserves the source file', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-image-save-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const dest = path.join(tmp, 'saved.svg');
  let app;
  const desktopAppDir = process.env.AGY_RENDERER_DIR ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR)) : process.cwd();
  const { startAgyServer } = await import(path.join(desktopAppDir, 'dist-server/server/index.js'));
  const server = await startAgyServer({ port: 0, defaultCwd: tmp, authToken: 'image-actions-test' });
  t.after(() => server.stop());
  const page = await openRenderer(t, { desktopAppDir, origin: server.url,
    prepare: p => p.route('**/api/workspace/image?**', route => route.continue()), onElectron: async instance => {
    app = instance;
    await app.evaluate(({ session }, url) => session.defaultSession.cookies.set({
      url, name: 'agy_session', value: 'image-actions-test', httpOnly: true,
    }), server.url);
    await app.evaluate(({ BrowserWindow, Menu, dialog }, destination) => {
      global.imageMenuCount = 0;
      Menu.prototype.popup = function () { global.imageMenu = this; global.imageMenuCount++; };
      BrowserWindow.getAllWindows()[0].webContents.copyImageAt = (x,y) => { global.copyPoint = [x,y]; };
      dialog.showSaveDialog = async (_win, options) => {
        global.suggestedName = options.defaultPath;
        return { canceled: !!global.cancelSave, filePath: destination };
      };
      dialog.showMessageBox = async (_win, options) => { global.saveError = options.detail; return { response: 0 }; };
    }, dest);
  } });
  // Chromium omits long data URLs from its native context-menu parameters.
  const bytes = svg.replace('</svg>', '<!--' + 'x'.repeat(1700000) + '--></svg>');
  const image = await sendImage(page, bytes);
  async function menu(img, count) {
    await img.click({ button: 'right', position: { x: 10, y: 10 } });
    await t.waitFor(async () => assert.equal(await app.evaluate(() => global.imageMenuCount), count), { timeout: 2000 });
    const labels = await app.evaluate(() => global.imageMenu.items.map(i => i.label));
    assert.ok(labels.includes('Copy Image') && labels.includes('Save Image As…'));
  }
  await menu(image, 1);
  await image.evaluate(img => { img.style.transform = 'translateX(48px)'; });
  await app.evaluate(() => global.imageMenu.items.find(i => i.label === 'Copy Image').click());
  await t.waitFor(async () => assert.ok(await app.evaluate(() => global.copyPoint)));
  const point = await app.evaluate(() => global.copyPoint);
  assert.ok(await image.evaluate((img,[x,y]) => document.elementFromPoint(x,y) === img, point));
  await app.evaluate(() => {
    global.cancelSave = true;
    return global.imageMenu.items.find(i => i.label === 'Save Image As…').click();
  });
  await assert.rejects(fs.access(dest), { code: 'ENOENT' });
  await image.click();
  await menu(page.locator('.lightbox-img'), 2);
  await app.evaluate(() => {
    global.cancelSave = false;
    return global.imageMenu.items.find(i => i.label === 'Save Image As…').click();
  });
  await t.waitFor(async () => assert.equal(await fs.readFile(dest, 'utf8'), bytes));
  assert.equal(path.basename(await app.evaluate(() => global.suggestedName)), 'Figure #1.svg');
  await page.keyboard.press('Escape');
  const original = path.join(tmp, 'Local #2.svg');
  await fs.writeFile(original, svg);
  await page.evaluate(file => emit({ type: 'session_update', params: { sessionId: 'A', update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '![Workspace preview](<' + file + '>)' },
  } } }), original.replaceAll('#', '%23'));
  const local = page.getByRole('img', { name: 'Workspace preview' });
  await local.evaluate(img => img.decode());
  await menu(local, 3);
  assert.ok(await app.evaluate(() => global.imageMenu.items.some(i => i.label === 'Show in Finder')));
  await app.evaluate(() => global.imageMenu.items.find(i => i.label === 'Save Image As…').click());
  await t.waitFor(async () => assert.equal((await fs.stat(dest)).size, Buffer.byteLength(svg)));
  assert.equal(await fs.readFile(dest, 'utf8'), svg);
  assert.equal(path.basename(await app.evaluate(() => global.suggestedName)), 'Local #2.svg');
  assert.equal(await app.evaluate(() => global.saveError), undefined);
});

test('pinch zoom anchors the image, supports pan and fit, and does not scale the chat', async t => {
  const page = await openRenderer(t);
  const inline = await sendImage(page);
  await inline.click();
  const viewer = page.getByRole('dialog', { name: 'Figure #1.svg' });
  const image = viewer.locator('img');
  const before = await image.boundingBox();
  const chatWidth = (await inline.boundingBox()).width;
  const point = { x: before.x + before.width * 0.64, y: before.y + before.height * 0.58 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizePinchGesture', { ...point, gestureSourceType: 'mouse', scaleFactor: 2 });
  await t.waitFor(async () => assert.ok((await image.boundingBox()).width > before.width * 1.5));
  const after = await image.boundingBox();
  assert.ok(Math.abs((point.x - after.x) / after.width - 0.64) < 0.01);
  assert.ok(Math.abs((point.y - after.y) / after.height - 0.58) < 0.01);
  assert.equal(await page.evaluate(() => visualViewport.scale), 1);
  assert.equal((await inline.boundingBox()).width, chatWidth);
  await page.mouse.move(point.x, point.y); await page.mouse.down();
  await page.mouse.move(point.x - 40, point.y - 20); await page.mouse.up();
  assert.ok((await image.boundingBox()).x < after.x - 30);
  await viewer.getByRole('button', { name: 'Fit image' }).click();
  assert.equal((await image.boundingBox()).width, before.width);
  await cdp.send('Input.synthesizePinchGesture', { ...point, gestureSourceType: 'touch', scaleFactor: 1.8 });
  await t.waitFor(async () => assert.ok((await image.boundingBox()).width > before.width * 1.3));
  await cdp.send('Input.synthesizePinchGesture', { ...point, gestureSourceType: 'touch', scaleFactor: 0.4 });
  await t.waitFor(async () => assert.equal((await image.boundingBox()).width, before.width));
  await page.keyboard.press('Escape');
  assert.equal(await viewer.count(), 0);
});

test('arrow keys reach deferred images and newly arrived images in the open chat only', async t => {
  const page = await openRenderer(t, {
    prepare: p => p.addInitScript(() => { window.requestIdleCallback = () => 1; }),
  });
  // The first chat also has an image. It must not become a neighbor in chat B.
  await sendImage(page);
  await page.evaluate(data => {
    const image = name => ({ sessionUpdate: 'agent_message_chunk',
      content: { type: 'image', mimeType: 'image/svg+xml', data, name } });
    window.replay = { B: Array.from({ length: 90 }, (_, i) => [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Prompt ' + i } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: i === 40
        ? '![Earlier chart](data:image/svg+xml;base64,' + data + ')' : 'Reply ' + i } },
    ]).flat().concat(image('Latest chart')) };
    window.appendChart = () => emit({ type: 'session_update', params: { sessionId: 'B', update: image('New chart') } });
  }, Buffer.from(svg).toString('base64'));
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await page.getByRole('button', { name: 'Enlarge Latest chart' }).click();
  assert.equal(await page.locator('.pending-history-text').filter({ hasText: 'Earlier chart' }).count(), 1);
  const dialog = await page.getByRole('dialog').elementHandle();
  const check = async name => {
    await page.getByRole('dialog', { name, exact: true }).locator('img').evaluate(img => img.decode());
    assert.ok(await dialog.evaluate(el => el === document.querySelector('.lightbox-backdrop')));
  };
  await page.keyboard.press('ArrowLeft');
  await check('Earlier chart');
  await page.keyboard.press('ArrowLeft');
  await check('Earlier chart');
  await page.keyboard.press('ArrowRight');
  await check('Latest chart');
  await page.evaluate(() => appendChart());
  await page.getByRole('button', { name: 'Enlarge New chart' }).waitFor({ state: 'attached' });
  await page.keyboard.press('ArrowRight');
  await check('New chart');
  await page.keyboard.press('ArrowRight');
  await check('New chart');
  await page.keyboard.press('Escape');
  await page.locator('.session-item').filter({ hasText: 'Conversation A' }).click();
  await page.getByRole('button', { name: 'Enlarge Figure #1.svg' }).click();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('dialog', { name: 'Figure #1.svg' }).waitFor();
  assert.equal(await page.evaluate(() => messages.filter(m => ['prompt', 'cancel'].includes(m.type)).length), 0);
});
