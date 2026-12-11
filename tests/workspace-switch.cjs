const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

async function openWorkspaces(t, { latency = 0, held = [], pinned = ['/fixture', '/beta/', '/gamma', '/unavailable', '/'] } = {}) {
  const page = await openRenderer(t, {
    reducedMotion: 'no-preference',
    prepare: p => p.addInitScript(({ latency, held, pinned }) => {
      localStorage.setItem('agy.workspaces', JSON.stringify(pinned));
      const counts = new Map();
      const history = [{ cwd: '/beta/', sessionId: 'history-beta', title: 'Earlier beta conversation' }];
      window.heldFolders = new Set(held);
      window.pendingReplies = [];
      window.handleFixtureRequest = (msg, respond) => {
        if (msg.type === 'session_list') {
          respond({ type: 'session_list', sessions: history });
          return true;
        }
        if (msg.type !== 'session_new' && msg.type !== 'session_load') return false;
        const finish = (failed = false) => {
          if (failed) return respond({ type:'error', action:msg.type, message:'Test workspace unavailable' });
          if (msg.type === 'session_load') {
            return respond({ type:'session_loaded', sessionId:msg.sessionId, cwd:msg.cwd, result:{} });
          }
          const seq = (counts.get(msg.cwd) || 0) + 1;
          counts.set(msg.cwd, seq);
          const sessionId = msg.cwd + '#' + seq;
          history.push({ cwd: msg.cwd, sessionId, title: 'Chat ' + sessionId });
          respond({ type:'session_created', cwd:msg.cwd, result:{ sessionId } });
        };
        if (window.heldFolders.has(msg.cwd)) window.pendingReplies.push({ cwd:msg.cwd, finish });
        else if (latency) setTimeout(finish, latency);
        else finish();
        return true;
      };
    }, {latency,held,pinned}),
  });
  await ready(page, '/fixture');
  return page;
}

function row(page, cwd) {
  const name = cwd.split('/').pop() || '/';
  return page.locator('.ws-item').filter({ has: page.getByText(name, {exact:true}) });
}
function folder(page, cwd) { return row(page, cwd).locator('.ws-item-main'); }
function ready(page, cwd) {
  return page.waitForFunction(cwd => messages.some(m => m.type === 'session_new') &&
    document.querySelector('.topbar-cwd')?.title === 'Workspace: ' + cwd + ' — click to switch folder' &&
    !document.querySelector('.dock-inline-actions [role=status]'), cwd);
}
function deliver(page, cwd, failed = false) {
  return page.evaluate(({cwd,failed}) => {
    const index = pendingReplies.findIndex(r => r.cwd === cwd);
    if (index < 0) throw Error('No pending session for ' + cwd);
    pendingReplies.splice(index,1)[0].finish(failed);
  }, {cwd,failed});
}
function backendActions(page) {
  return page.evaluate(() => messages.filter(m => ['session_new','session_load','cancel'].includes(m.type))
    .map(m => [m.type, m.cwd ?? m.sessionId]));
}

test('workspace selection shows only its sessions and keeps the startup folder available', async t => {
  const page = await openWorkspaces(t, { pinned: ['/beta'], held: ['/beta'] });
  const home = folder(page, '/fixture');
  const sessionTitles = page.locator('.session-item-title');
  const all = page.getByRole('button', { name: 'all', exact: true });
  assert.equal(await home.count(), 1);
  await folder(page, '/beta').click();
  await page.waitForFunction(() => pendingReplies.length === 1);
  assert.deepEqual(await sessionTitles.allTextContents(), ['Earlier beta conversation'],
    'show the chosen folder immediately, even before its session opens');
  await deliver(page, '/beta');
  await ready(page, '/beta');
  assert.equal(await home.count(), 1, 'switching away must not remove the startup workspace');

  const beforeReturn = await backendActions(page);
  await home.click();
  await ready(page, '/fixture');
  assert.deepEqual(await backendActions(page), beforeReturn, 'return to the existing startup chat');
  assert.deepEqual(await sessionTitles.allTextContents(), ['Chat /fixture#1']);
  await all.click();
  await page.getByText('Earlier beta conversation', { exact: true }).click();
  await ready(page, '/beta');
  assert.ok((await sessionTitles.allTextContents()).includes('Chat /fixture#1'),
    'opening a chat in All does not choose a workspace filter');
  await folder(page, '/beta').click();
  assert.deepEqual(await sessionTitles.allTextContents(), ['Earlier beta conversation'],
    'choosing even the current folder reapplies its filter');
});

test('workspace clicks resume the last selected chat, including a background turn; only + creates another', async t => {
  const page = await openWorkspaces(t);
  const input = page.getByRole('textbox',{name:'Prompt input'});
  await input.fill('Original workspace turn'); await input.press('Enter');
  await page.waitForFunction(() => messages.some(m => m.type === 'prompt'));
  await folder(page,'/beta').click(); await ready(page,'/beta');
  await page.locator('.session-item').filter({hasText:'Earlier beta conversation'}).click();
  await page.waitForFunction(() => messages.some(m=>m.type==='session_load' && m.sessionId==='history-beta') &&
    !document.querySelector('.dock-inline-actions [role=status]'));
  await page.evaluate(() => {
    for (const [sessionId,text] of [['/fixture#1','Output while away'], ['history-beta','My chosen beta conversation']])
      emit({type:'session_update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
  });
  const before = await backendActions(page);
  await folder(page,'/fixture').click(); await ready(page,'/fixture');
  assert.deepEqual(await backendActions(page),before,'an already open workspace must not create or reload a session');
  await page.getByText('Output while away',{exact:true}).waitFor();
  assert.equal(await page.locator('.app-shell').getAttribute('data-streaming'),'true');
  await folder(page,'/fixture').click();
  await folder(page,'/beta').click(); await ready(page,'/beta');
  await page.getByText('My chosen beta conversation',{exact:true}).waitFor();
  assert.deepEqual(await backendActions(page),before);
  await row(page,'/beta').getByRole('button',{name:'New session in beta'}).click();
  await page.waitForFunction(() => messages.filter(m=>m.type==='session_new' && m.cwd==='/beta').length===1);
  await page.waitForFunction(() => !document.querySelector('.assistant-markdown'));
  await folder(page,'/fixture').click(); await ready(page,'/fixture');
  await folder(page,'/beta').click(); await ready(page,'/beta');
  assert.equal(await page.locator('.assistant-markdown').count(),0,'return to the explicitly created fresh chat');
  assert.deepEqual(await backendActions(page),[...before,['session_new','/beta']]);
});

test('cold switches acknowledge immediately, coalesce in flight, and never send a draft to the previous folder', async t => {
  const page = await openWorkspaces(t,{held:['/beta','/gamma','/unavailable']});
  const input = page.getByRole('textbox',{name:'Prompt input'});
  await input.fill('Keep this unsent draft');
  await folder(page,'/beta').click();
  await page.waitForFunction(()=>pendingReplies.length===1);
  assert.equal(await folder(page,'/beta').getAttribute('aria-busy'),'true');
  assert.match(await page.locator('.topbar-cwd').getAttribute('title'),/^Workspace: \/fixture /);
  await input.press('Enter');
  assert.equal(await page.evaluate(()=>messages.filter(m=>m.type==='prompt').length),0);
  await folder(page,'/beta').click();
  await folder(page,'/gamma').click();
  await folder(page,'/beta').click();
  assert.deepEqual(await backendActions(page),[['session_new','/fixture'],['session_load','/beta'],['session_new','/gamma']]);
  await deliver(page,'/gamma');
  assert.equal(await folder(page,'/beta').getAttribute('aria-busy'),'true','a late reply must not win selection');
  await deliver(page,'/beta'); await ready(page,'/beta');
  await folder(page,'/gamma').click(); await ready(page,'/gamma');
  assert.deepEqual(await backendActions(page),[['session_new','/fixture'],['session_load','/beta'],['session_new','/gamma']]);
  await folder(page,'/unavailable').click();
  await deliver(page,'/unavailable',true);
  await ready(page,'/gamma');
  await page.getByText('Test workspace unavailable',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'Keep this unsent draft');
});

test('returning to a confirmed chat supersedes a late fresh-chat reply in the same workspace', async t => {
  const page = await openWorkspaces(t);
  await folder(page, '/beta').click();
  await ready(page, '/beta');
  await page.evaluate(() => {
    emit({type:'session_update',params:{sessionId:'history-beta',update:{
      sessionUpdate:'agent_message_chunk',content:{type:'text',text:'The beta chat I selected'}
    }}});
    heldFolders.add('/beta');
  });
  await row(page, '/beta').getByRole('button',{name:'New session in beta'}).click();
  await page.waitForFunction(() => pendingReplies.length === 1);
  await folder(page, '/fixture').click();
  await ready(page, '/fixture');
  await folder(page, '/beta').click();
  await ready(page, '/beta');
  await deliver(page, '/beta');
  await folder(page, '/fixture').click();
  await ready(page, '/fixture');
  await folder(page, '/beta').click();
  await ready(page, '/beta');
  await page.getByText('The beta chat I selected',{exact:true}).waitFor();
  assert.deepEqual(await backendActions(page), [['session_new','/fixture'],['session_load','/beta'],['session_new','/beta']]);
  await folder(page, '/').click();
  await ready(page, '/');
});

test('picking an already open folder and unpinning the current folder reuse confirmed chats', async t => {
  const page = await openWorkspaces(t);
  await folder(page, '/beta').click(); await ready(page, '/beta');
  await folder(page, '/fixture').click(); await ready(page, '/fixture');
  const before = await backendActions(page);
  await page.route('**/api/workspace/pick-folder', route => route.fulfill({ json: {path:'/beta/'} }));
  await page.getByRole('button', { name: 'all', exact: true }).click();
  await page.locator('.topbar-cwd').click();
  await ready(page, '/beta');
  assert.deepEqual(await page.locator('.session-item-title').allTextContents(), ['Earlier beta conversation']);
  assert.deepEqual(await backendActions(page), before);
  await row(page, '/beta').getByRole('button',{name:'Remove beta',exact:true}).click();
  await ready(page, '/fixture');
  assert.deepEqual(await backendActions(page), before);
});

test('a late Git diff cannot repaint the previous workspace over the current one', async t => {
  const page = await openWorkspaces(t);
  await page.evaluate(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.diffReplies = {};
    window.resolvedBranches = {};
    window.resolveDiff = (cwd, branch) => {
      resolvedBranches[cwd] = branch;
      for (const fn of (diffReplies[cwd] || []).splice(0)) fn(branch);
    };
    window.fetch = (input, options) => {
      const url = new URL(input, location.href);
      if (url.pathname !== '/api/git/status') return fetchOriginal(input, options);
      const cwd = url.searchParams.get('cwd');
      if (cwd in resolvedBranches) {
        return Promise.resolve(Response.json({
          isGitRepo: true, branch: resolvedBranches[cwd], staged: [], unstaged: [],
        }));
      }
      return new Promise(resolve => {
        (diffReplies[cwd] ??= []).push(branch => resolve(Response.json({
          isGitRepo: true, branch, staged: [], unstaged: [],
        })));
      });
    };
  });
  await page.keyboard.press('Control+r');
  await page.waitForFunction(() => (diffReplies['/fixture']?.length || 0) > 0);
  await folder(page,'/beta').click(); await ready(page,'/beta');
  await page.waitForFunction(() => (diffReplies['/beta']?.length || 0) > 0);
  await page.evaluate(() => resolveDiff('/beta', 'beta-branch'));
  const inspector = page.locator('.tui-inspector');
  await inspector.getByText(/git:\(beta-branch\)/).waitFor();
  await page.evaluate(async () => {
    resolveDiff('/fixture', 'old-branch');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.ok((await inspector.innerText()).includes('git:(beta-branch)'));
  assert.ok(!(await inspector.innerText()).includes('git:(old-branch)'));
});

test('workspace revisit timings', {skip: !process.env.AGY_WORKSPACE_TIMING}, async t => {
  const latency = 350;
  const page = await openWorkspaces(t,{latency});
  await folder(page,'/beta').click(); await ready(page,'/beta');
  const before = (await backendActions(page)).length;
  const timings = [];
  for (const cwd of ['/fixture','/beta','/fixture','/beta','/fixture','/beta']) {
    const target = folder(page,cwd);
    await target.evaluate((btn,cwd) => {
      window.switchPaint = new Promise((resolve,reject) => {
        const timeout = setTimeout(()=>reject(Error('Workspace not ready')),5000);
        btn.addEventListener('pointerdown', event => {
          const check = () => {
            if (document.querySelector('.topbar-cwd')?.title !== 'Workspace: '+cwd+' — click to switch folder' ||
                document.querySelector('.dock-inline-actions [role=status]')) return requestAnimationFrame(check);
            requestAnimationFrame(()=>setTimeout(()=>{ clearTimeout(timeout); resolve(performance.now()-event.timeStamp); },0));
          };
          requestAnimationFrame(check);
        },{once:true});
      });
    },cwd);
    await target.click();
    timings.push(+(await page.evaluate(()=>window.switchPaint)).toFixed(1));
  }
  console.log('Workspace benchmark '+JSON.stringify({simulatedSessionSetupMs:latency,
    additionalSessionRequests:(await backendActions(page)).length-before, clickToReadyFrameMs:timings}));
});
