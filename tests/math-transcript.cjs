const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

const tex = String.raw`\frac{\partial f}{\partial x}=\int_0^1\sqrt{1+x^2}\,dx`;
const heading = '## Response function';
const mixed = [
  heading, 'Inline \\(x_i\\), escaped \\$5, and `$literal$`.',
  '$$\n' + tex + '\n$$', '\u005c[' + tex + '\u005c]',
  '```math\na^2+b^2=c^2\n```',
  '| mode | value |\n| --- | --- |\n| A | $v$ |',
  '- [x] evaluated\n- [ ] check\n  - nested item',
  '```js\nconst value = 42; // $notMath$\n```',
  'See [paper][source]. A footnote[^note].',
  '<b>literal HTML</b>', '[source]: https://example.test/paper', '[^note]: Footnote with $k$.',
].join('\n\n');

function chunk(page, text) {
  return page.evaluate(text => emit({type:'session_update',params:{sessionId:'A',update:{
    sessionUpdate:'agent_message_chunk',content:{type:'text',text}
  }}}), text);
}

async function renderSample(t, rendererDir) {
  const page = await openRenderer(t, { rendererDir, prepare: page => page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.copied = text; return Promise.resolve(); } } });
  }) });
  const input = page.getByRole('textbox',{name:'Prompt input'});
  await input.fill(String.raw`Check \(x^2\) and ` + '`$notMath$`');
  await input.press('Enter');
  await page.waitForFunction(() => messages.some(m => m.type === 'prompt'));
  await chunk(page, mixed);
  await page.evaluate(() => emit({type:'turn_finished',sessionId:'A',reqId:messages.find(m=>m.type==='prompt').reqId,result:{stopReason:'end_turn'}}));
  const md = page.locator('.assistant-markdown');
  await md.locator('section.footnotes').waitFor();
  await md.locator('.katex-display').first().scrollIntoViewIfNeeded();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const read = await md.evaluate(el => ({
    tex: [...el.querySelectorAll('annotation')].map(a=>a.textContent),
    headings: [...el.querySelectorAll('h2')].map(a=>a.textContent),
    table: el.querySelector('table').textContent,
    checkboxes: [...el.querySelectorAll('input')].map(x=>x.checked),
    code: el.querySelector('.tui-code-block pre').textContent,
    highlight: el.querySelector('.hljs-keyword')?.textContent,
    link: el.querySelector('a[href^="https:"]')?.href,
    literal: el.textContent.includes('<b>literal HTML</b>'),
    height: el.getBoundingClientRect().height,
  }));
  await md.locator('.tui-code-block button').click();
  assert.equal(await page.evaluate(()=>window.copied), 'const value = 42; // $notMath$\n');
  await page.getByRole('button',{name:'[COPY MD]',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.copied), mixed);
  assert.equal(await page.locator('.tui-user-text .katex').count(),1);
  assert.equal(read.tex.length,6);
  assert.equal(read.highlight,'const');
  assert.deepEqual(read.checkboxes,[true,false]);
  assert.ok(read.literal);
  const plate = md.locator('.katex-display').first();
  await plate.scrollIntoViewIfNeeded();
  const shot = await plate.screenshot({animations:'disabled'});
  return { page, read, shot };
}

test('math, Markdown, accessibility markup and copy retain their original output',async t=>{
  const after = await renderSample(t, process.env.AGY_RENDERER_DIR);
  if (process.env.AGY_BASELINE_DIR) {
    const before = await renderSample(t, process.env.AGY_BASELINE_DIR);
    assert.deepEqual(after.read, before.read);
    assert.ok(after.shot.equals(before.shot),'equation plate pixels differ from the prior app');
  }
});

test('reading older equations holds position while the answer streams, and Latest returns to the tail',async t=>{
  const page = await openRenderer(t);
  await page.waitForFunction(()=>messages.some(m=>m.type==='session_new'));
  const body = Array.from({length:140},(_,i)=>'Section '+i+'\n\n$$\n'+tex+'+'+i+'\n$$').join('\n\n');
  await chunk(page,body+'\n\nCurrent tail.');
  const top = page.getByText('Section 0',{exact:true});
  const port = page.locator('.transcript-scroll');
  await port.evaluate(el=>{ el.scrollTop = -el.scrollHeight; });
  await top.waitFor();
  await top.scrollIntoViewIfNeeded();
  await page.locator('.jump-bottom-btn').waitFor();
  const measure = () => top.evaluate(el=>el.getBoundingClientRect().top);
  await page.waitForFunction(()=>!document.querySelector('.pending-history-text'));
  const prior = await measure();
  await chunk(page,' More text and $E=mc^2$.');
  await page.waitForFunction(()=>[...document.querySelectorAll('annotation')].some(el=>el.textContent==='E=mc^2'));
  assert.ok(Math.abs((await measure())-prior)<2,'app pulled the reader away from an earlier equation');
  await page.locator('.jump-bottom-btn').click();
  await page.waitForFunction(()=>!document.querySelector('.jump-bottom-btn'));
  await page.waitForFunction(() => {
    const el = document.querySelector('.transcript-scroll');
    return Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<2;
  });
  assert.equal(await page.locator('.katex-display').count(),140);
});

test('select-all materializes older rich text even when the browser has had no idle time', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    window.requestIdleCallback = () => 1;
    window.cancelIdleCallback = () => {};
  }) });
  await page.waitForFunction(()=>messages.some(m=>m.type==='session_new'));
  await page.evaluate(() => {
    window.replay = {B: Array.from({length:65},(_,i)=>[
      {sessionUpdate:'user_message_chunk',content:{type:'text',text:'Prompt '+i+' with $u_{'+i+'}$'}},
      {sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Answer '+i+' with $v_{'+i+'}$'}},
    ]).flat()};
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({hasText:'Conversation B'}).click();
  await page.getByText('Answer 64 with',{exact:false}).last().waitFor();
  assert.ok(await page.locator('.pending-history-text').count()>0);
  await page.keyboard.press('Meta+a');
  await page.waitForFunction(()=>!document.querySelector('.pending-history-text'));
  assert.equal(await page.locator('.assistant-markdown .katex').count(),65);
  assert.equal(await page.locator('.tui-user-text .katex').count(),65);
});

test('equation spacing across long Markdown slices matches the prior renderer', {
  skip: !process.env.AGY_BASELINE_DIR
}, async t => {
  const sizes = [];
  for (const rendererDir of [process.env.AGY_BASELINE_DIR, process.env.AGY_RENDERER_DIR]) {
    const page = await openRenderer(t, {rendererDir});
    await page.waitForFunction(()=>messages.some(m=>m.type==='session_new'));
    const body = Array.from({length:90},(_,i)=>'Region '+i+'\n\n$$\n'+tex+'+'+i+'\n$$').join('\n\n');
    await chunk(page, body+'\n\nEnd.');
    const mark = page.getByText('Region 45',{exact:true});
    await mark.waitFor({state:'attached'});
    await mark.evaluate(el=>el.scrollIntoView({block:'center'}));
    await page.evaluate(async()=>{await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    sizes.push(await page.evaluate(()=>{
      const md = document.querySelector('.assistant-markdown');
      const ps = [...md.querySelectorAll('p')];
      const base = ps.find(el=>el.textContent==='Region 43').getBoundingClientRect().top;
      return [43,44,45,46,47].map(i=>{
        const p=ps.find(el=>el.textContent==='Region '+i).getBoundingClientRect();
        const plate=[...md.querySelectorAll('.katex-display')].find(el=>el.querySelector('annotation').textContent.endsWith('+'+i)).getBoundingClientRect();
        return [p.top-base,plate.top-p.top,plate.height,plate.width];
      });
    }));
  }
  assert.deepEqual(sizes[1], sizes[0]);
});

test('extending a math-heavy list keeps already typeset equations in the DOM', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const sections = Array.from({ length: 4 }, (_, group) => {
    const rows = Array.from({ length: 16 }, (_, i) => {
      const n = 16 * group + i + 1;
      return n + ". $f_{" + n + "}(x)=\\sin(" + n + "x)$ and $g_{" + n + "}(x)=\\cos(" + n + "x)$.";
    });
    return rows.join('\n') + '\n\n$$\nI_{' + group + '}=0\n$$';
  });
  const source = sections.join('\n\n')+'\n\nComplete.';
  const initial = source.slice(0, source.indexOf('46. $'));
  await chunk(page, initial);
  await page.waitForFunction(() => document.querySelectorAll('.assistant-markdown annotation').length >= 92);
  await page.evaluate(() => { window.originalMath = [...document.querySelectorAll('.assistant-markdown .katex')]; });
  await chunk(page, source.slice(initial.length));
  await page.getByText('Complete.', { exact: true }).waitFor();
  assert.equal(await page.locator('.assistant-markdown annotation').count(), 132);
  assert.ok(await page.evaluate(() => originalMath.every(el => el.isConnected)));
});

test('scrolling into an older history page typesets the visible turn before idle hydration', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    window.requestIdleCallback = () => 1;
    window.cancelIdleCallback = () => {};
  }) });
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(() => {
    window.replay = { B: Array.from({length: 90}, (_, i) => [
      {sessionUpdate:'user_message_chunk', content:{type:'text', text:'Question '+i}},
      {sessionUpdate:'agent_message_chunk', content:{type:'text', text:'The energy of mode '+i+' is\n\n$$\nE_{'+i+'}=0\n$$'}},
    ]).flat() };
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({hasText:'Conversation B'}).click();
  await page.locator('.assistant-markdown').last().locator('.katex').waitFor();
  for (const index of [0, 45]) {
    const row = page.locator('.tui-assistant-turn').nth(index);
    await row.evaluate(el => el.scrollIntoView({block:'center'}));
    await row.locator('.katex-display').waitFor();
    assert.equal(await row.locator('annotation').textContent(), 'E_{'+index+'}=0');
    assert.ok(await row.evaluate(el => {
      const bounds = el.getBoundingClientRect(), port = el.closest('.transcript-scroll').getBoundingClientRect();
      return bounds.top < port.bottom && bounds.bottom > port.top;
    }));
  }
  await page.locator('.jump-bottom-btn').click();
  await page.waitForFunction(() => {
    const port = document.querySelector('.transcript-scroll');
    return port.scrollHeight - port.clientHeight - port.scrollTop < 3;
  });
});
