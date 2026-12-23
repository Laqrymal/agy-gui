const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('native context menus handle files, Open With, URLs, bare URLs, and workspaces', {
  skip: !process.env.AGY_TEST_ELECTRON,
}, async t => {
  let app;
  const isMac = process.platform === 'darwin';
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-menu-test-'));
  const realFile = path.join(tempRoot, 'notes.md');
  fs.writeFileSync(realFile, '# test\n');
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const desktopAppDir = process.env.AGY_RENDERER_DIR
    ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR)) : path.resolve('.');
  const workspaceName = 'Notes #1 (100%)';
  const workspacePath = '/Projects/' + workspaceName;
  const page = await openRenderer(t, {desktopAppDir, prepare: page => page.addInitScript(workspacePath => {
    localStorage.setItem('agy.workspaces', JSON.stringify([workspacePath, '/Second workspace']));
  }, workspacePath), onElectron: async instance => {
    app = instance;
    await app.evaluate(({ Menu, clipboard, shell }) => {
      global.copiedPaths = [];
      global.revealedFiles = [];
      global.openedPaths = [];
      global.openedUrls = [];
      global.popupCount = 0;
      Menu.prototype.popup = function () { global.linkMenu = this; global.popupCount++; };
      clipboard.writeText = text => global.copiedPaths.push(text);
      shell.showItemInFolder = file => global.revealedFiles.push(file);
      shell.openPath = async file => { global.openedPaths.push(file); return ''; };
      shell.openExternal = async url => { global.openedUrls.push(url); };
    });
  }});
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const filename = 'analysis_summary_v3_1.md';
  const missingAbs = '/workspace/Research Notes/' + filename;
  const text = '[`notes.md`](' + encodeURI('file://' + realFile) + '#L1) · ' +
    '[`' + filename + '`](' + encodeURI('file://' + missingAbs) + '#L8) · ' +
    '[different label](<subdir/My Report.md>) · [web](https://example.org/a.md) · [section](#note)';
  await page.evaluate(text => emit({ type:'session_update',params:{sessionId:'A',update:{
    sessionUpdate:'agent_message_chunk',content:{type:'text',text}
  }}}),text);
  async function waitMenu(count) {
    for (let i = 0; i < 120; i++) {
      if (await app.evaluate(() => global.popupCount) === count) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error(`Expected native menu #${count}, got ${await app.evaluate(() => global.popupCount)}`);
  }
  const inspectMenu = () => app.evaluate(() =>
    global.linkMenu.items
      .filter(item => item.type !== 'separator')
      .map(item => ({
        label: item.label,
        enabled: item.enabled,
        hasSubmenu: Boolean(item.submenu),
        subLabels: item.submenu ? item.submenu.items.filter(s => s.type !== 'separator').map(s => s.label) : null,
      })),
  );
  const clickEnabledActions = () => app.evaluate(() => {
    const actions = global.linkMenu.items.filter(item => item.type !== 'separator');
    actions.filter(item => item.enabled && !item.submenu).forEach(item => item.click());
    return actions.map(item => item.label);
  });

  // 1. Existing file link: Open, Open With (macOS), Copy Path/Folder/Name, Show in Finder
  await page.getByRole('link', { name: 'notes.md' }).click({ button: 'right' });
  await waitMenu(1);
  const realMeta = await inspectMenu();
  const expectedFileLabels = [
    'Open',
    ...(isMac ? ['Open With'] : []),
    'Copy File Path',
    'Copy Enclosing Folder Path',
    'Copy File Name',
    isMac ? 'Show in Finder' : 'Show in File Manager',
  ];
  assert.deepEqual(realMeta.map(m => m.label), expectedFileLabels);
  assert.equal(realMeta[0].enabled, true, 'Open must be enabled for an existing file');
  if (isMac) {
    const openWith = realMeta.find(m => m.label === 'Open With');
    assert.equal(openWith.enabled, true);
    assert.ok(openWith.subLabels.includes('Other…'), 'Open With submenu must offer Other…');
  }
  await clickEnabledActions();
  assert.deepEqual(await app.evaluate(() => global.openedPaths), [realFile]);
  assert.deepEqual(await app.evaluate(() => global.revealedFiles), [realFile]);
  assert.deepEqual(await app.evaluate(() => global.copiedPaths), [realFile, path.dirname(realFile), 'notes.md']);

  // 2. Missing file link: Copy items stay enabled; Open/Open With/Show in Finder disabled
  await page.getByRole('link', { name: filename }).click({ button: 'right' });
  await waitMenu(2);
  const missingMeta = await inspectMenu();
  assert.equal(missingMeta.find(m => m.label === 'Open').enabled, false);
  assert.equal(missingMeta.find(m => m.label === 'Copy File Path').enabled, true);
  assert.equal(missingMeta.find(m => m.label === (isMac ? 'Show in Finder' : 'Show in File Manager')).enabled, false);
  await clickEnabledActions();
  assert.deepEqual(await app.evaluate(() => global.copiedPaths.slice(-3)), [missingAbs, path.dirname(missingAbs), filename]);
  assert.ok(!(await page.getByRole('link',{name:filename}).getAttribute('href'))?.startsWith('file:'));

  // 3. Relative file link resolves against active workspace
  const relative = page.getByRole('link',{name:'different label'});
  await relative.click({button:'right'}); await waitMenu(3); await clickEnabledActions();
  assert.deepEqual(await app.evaluate(()=>global.copiedPaths.slice(-3)), ['/fixture/subdir/My Report.md','/fixture/subdir','My Report.md']);

  // 4. Web URL link offers Open in Browser, Copy URL, and Copy Link Text
  const webLink = page.getByRole('link', { name: 'web', exact: true });
  assert.equal(await webLink.getAttribute('data-file-target'), null);
  await webLink.click({ button: 'right' });
  await waitMenu(4);
  assert.deepEqual(await clickEnabledActions(), ['Open in Browser', 'Copy URL', 'Copy Link Text']);
  assert.deepEqual(await app.evaluate(() => global.openedUrls), ['https://example.org/a.md']);
  assert.deepEqual(await app.evaluate(() => global.copiedPaths.slice(-2)), ['https://example.org/a.md', 'web']);

  // 5. Same-page anchor link does not pop a file or URL menu
  const sectionLink = page.getByRole('link', { name: 'section', exact: true });
  await sectionLink.click({ button: 'right' });
  await new Promise(r => setTimeout(r, 80));
  assert.equal(await app.evaluate(() => global.popupCount), 4);

  // 6. Switching workspace updates relative file resolution
  await page.evaluate(() => {
    window.replay = { B: [{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'[same target](<subdir/My Report.md>)'}}] };
    emit({type:'session_list',sessions:[{sessionId:'B',cwd:'/Second workspace',title:'Second chat'}]});
  });
  await expandWorkspace(page, '/Second workspace');
  await page.getByText('Second chat',{exact:true}).click();
  await page.getByRole('link',{name:'same target'}).click({button:'right'});
  await waitMenu(5); await clickEnabledActions();
  assert.deepEqual(await app.evaluate(()=>global.copiedPaths.slice(-3)), ['/Second workspace/subdir/My Report.md','/Second workspace/subdir','My Report.md']);

  // 7. Bare URL typed in a user message pops URL menu
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Check https://example.com/guide please');
  await input.press('Enter');
  const bareUrlEl = page.locator('.tui-user-turn').getByText(/https:\/\/example\.com\/guide/);
  await bareUrlEl.waitFor({ state: 'visible' });
  const box = await bareUrlEl.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const idx = node.textContent.indexOf('https://example.com/guide');
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx + 4);
        range.setEnd(node, idx + 12);
        const r = range.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return null;
  });
  assert.ok(box, 'Could not locate bare URL text bounds');
  await page.mouse.click(box.x, box.y, { button: 'right' });
  await waitMenu(6);
  assert.deepEqual(await clickEnabledActions(), ['Open in Browser', 'Copy URL']);
  assert.equal(await app.evaluate(() => global.openedUrls.at(-1)), 'https://example.com/guide');
  assert.equal(await app.evaluate(() => global.copiedPaths.at(-1)), 'https://example.com/guide');

  // 8. Workspace row menu includes Open Folder, Open With (macOS), Copy Workspace Path, Show in Finder
  const navigationRequests = () => page.evaluate(() => messages.filter(m => ['session_new', 'session_load'].includes(m.type)));
  const before = await navigationRequests();
  await page.locator('.sidebar-ws-list').getByText(workspaceName, { exact: true }).click({ button: 'right' });
  await waitMenu(7);
  assert.deepEqual(await clickEnabledActions(), [
    'Open Folder',
    ...(isMac ? ['Open With'] : []),
    'Copy Workspace Path',
    isMac ? 'Show in Finder' : 'Show in File Manager',
  ]);
  assert.equal(await app.evaluate(() => global.copiedPaths.at(-1)), workspacePath);
  assert.deepEqual(await navigationRequests(), before, 'using a workspace menu must not switch or create chats');
});
