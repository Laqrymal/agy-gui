const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('native path menus reveal and copy the exact file or workspace path', {
  skip: !process.env.AGY_TEST_ELECTRON,
}, async t => {
  let app;
  const desktopAppDir = process.env.AGY_RENDERER_DIR
    ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR)) : path.resolve('.');
  const workspaceName = 'Notes #1 (100%)';
  const workspacePath = '/Projects/' + workspaceName;
  const page = await openRenderer(t, {desktopAppDir, prepare: page => page.addInitScript(workspacePath => {
    localStorage.setItem('agy.workspaces', JSON.stringify([workspacePath, '/Second workspace']));
  }, workspacePath), onElectron: async instance => {
    app = instance;
    await app.evaluate(({ Menu, clipboard, shell }) => {
      // Exercise the production preload, scoped IPC, actual MenuItems and their
      // callbacks without displaying a blocking OS menu or overwriting the user's pasteboard.
      global.copiedPaths = [];
      global.revealedFiles = [];
      global.popupCount = 0;
      Menu.prototype.popup = function () { global.linkMenu = this; global.popupCount++; };
      clipboard.writeText = text => global.copiedPaths.push(text);
      shell.showItemInFolder = file => global.revealedFiles.push(file);
    });
  }});
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const filename = 'analysis_summary_v3_1.md';
  const absolute = '/workspace/Research Notes/' + filename;
  const text = '[`' + filename + '`](' + encodeURI('file://' + absolute) + '#L8) · ' +
    '[different label](<subdir/My Report.md>) · [web](https://example.org/a.md) · [section](#note)';
  await page.evaluate(text => emit({ type:'session_update',params:{sessionId:'A',update:{
    sessionUpdate:'agent_message_chunk',content:{type:'text',text}
  }}}),text);
  await page.locator('.assistant-markdown a code').click({button:'right'});
  async function waitMenu(count) {
    for (let i = 0; i < 50; i++) {
      if (await app.evaluate(() => global.popupCount) === count) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error('No native menu for the right-click');
  }
  await waitMenu(1);
  const clickActions = () => app.evaluate(() => {
    const actions = global.linkMenu.items.filter(item => item.type !== 'separator');
    actions.forEach(item => item.click());
    return actions.map(item => item.label);
  });
  assert.deepEqual(await clickActions(), ['Copy File Path','Copy Enclosing Folder Path',
    process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Manager']);
  assert.deepEqual(await app.evaluate(()=>global.revealedFiles), [absolute]);
  assert.deepEqual(await app.evaluate(()=>global.copiedPaths), [absolute,path.dirname(absolute)]);
  assert.ok(!(await page.getByRole('link',{name:filename}).getAttribute('href'))?.startsWith('file:'));
  const relative = page.getByRole('link',{name:'different label'});
  await relative.click({button:'right'}); await waitMenu(2); await clickActions();
  assert.equal(await app.evaluate(()=>global.revealedFiles.at(-1)), '/fixture/subdir/My Report.md');
  assert.deepEqual(await app.evaluate(()=>global.copiedPaths.slice(-2)), ['/fixture/subdir/My Report.md','/fixture/subdir']);
  for (const name of ['web','section']) {
    const link = page.getByRole('link',{name,exact:true});
    assert.equal(await link.getAttribute('data-file-target'),null);
    await link.click({button:'right'});
  }
  assert.equal(await app.evaluate(()=>global.popupCount),2);
  await page.evaluate(() => {
    window.replay = { B: [{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'[same target](<subdir/My Report.md>)'}}] };
    emit({type:'session_list',sessions:[{sessionId:'B',cwd:'/Second workspace',title:'Second chat'}]});
  });
  await expandWorkspace(page, '/Second workspace');
  await page.getByText('Second chat',{exact:true}).click();
  await page.getByRole('link',{name:'same target'}).click({button:'right'});
  await waitMenu(3); await clickActions();
  assert.equal(await app.evaluate(()=>global.revealedFiles.at(-1)), '/Second workspace/subdir/My Report.md');
  assert.deepEqual(await app.evaluate(()=>global.copiedPaths.slice(-2)), ['/Second workspace/subdir/My Report.md','/Second workspace/subdir']);

  const navigationRequests = () => page.evaluate(() => messages.filter(m => ['session_new', 'session_load'].includes(m.type)));
  const before = await navigationRequests();
  await page.locator('.sidebar-ws-list').getByText(workspaceName, { exact: true }).click({ button: 'right' });
  await waitMenu(4);
  assert.deepEqual(await clickActions(), ['Copy Workspace Path',
    process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Manager']);
  assert.equal(await app.evaluate(() => global.copiedPaths.at(-1)), workspacePath);
  assert.equal(await app.evaluate(() => global.revealedFiles.at(-1)), workspacePath);
  assert.deepEqual(await navigationRequests(), before, 'using a workspace menu must not switch or create chats');
});
