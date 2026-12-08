const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { openRenderer } = require('./renderer-fixture.cjs');

const displayTex = String.raw`\frac{\partial f}{\partial x}=\int_0^1\sqrt{1+x^2}\,dx`;
const alignedTex = '\\begin{aligned}\na &= b + c \\\\\nd &= e + f\n\\end{aligned}';

function dispatchCopy(page) {
  return page.evaluate(() => {
    const dt = new DataTransfer();
    const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
    const target = document.getSelection()?.anchorNode;
    const el = target instanceof Element ? target : target?.parentElement ?? document.body;
    el.dispatchEvent(ev);
    return {
      defaultPrevented: ev.defaultPrevented,
      plain: dt.getData('text/plain'),
      html: dt.getData('text/html'),
    };
  });
}

test('direct copying rendered inline, display, partial, multiline, and mixed formulas yields clean TeX', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Check $x^2 + y^2$ in prompt');
  await input.press('Enter');
  const req = await page.waitForFunction(() => messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();

  const reply = [
    'The dispersion is $E = \\hbar\\omega$ where $\\omega(k)$ holds.',
    '$$\n' + displayTex + '\n$$',
    '$$\n' + alignedTex + '\n$$',
    '```js\nconst s = "$notMath$";\n```',
    '| mode | energy |\n| --- | --- |\n| A | $\\epsilon_A$ |',
  ].join('\n\n');

  await page.evaluate(({ reply, reqId }) => {
    emit({
      type: 'session_update',
      params: { sessionId: 'A', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } } },
    });
    emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  }, { reply, reqId });

  await page.locator('.assistant-markdown table').waitFor();

  // 1. Partial drag inside a display equation expands to the full $$...$$ TeX without mutating selection
  await page.evaluate(() => {
    const display = document.querySelectorAll('.assistant-markdown .katex-display')[0];
    const htmlNode = display.querySelector('.katex-html');
    const walker = document.createTreeWalker(htmlNode, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.trim()) texts.push(walker.currentNode);
    }
    const range = document.createRange();
    range.setStart(texts[0], 0);
    range.setEnd(texts[Math.min(3, texts.length - 1)], 1);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const partialDisplay = await dispatchCopy(page);
  assert.equal(partialDisplay.defaultPrevented, true);
  assert.equal(partialDisplay.plain, `$$${displayTex}$$`);

  // 2. Multiline display equation preserves newlines inside $$ ... $$
  await page.evaluate(() => {
    const display = document.querySelectorAll('.assistant-markdown .katex-display')[1];
    const range = document.createRange();
    range.selectNodeContents(display);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const multiDisplay = await dispatchCopy(page);
  assert.equal(multiDisplay.defaultPrevented, true);
  assert.equal(multiDisplay.plain, `$$\n${alignedTex}\n$$`);

  // 3. Inline formula inside a user prompt copies as $...$
  await page.evaluate(() => {
    const userKatex = document.querySelector('.tui-user-text .katex');
    const range = document.createRange();
    range.selectNodeContents(userKatex.querySelector('.katex-html'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const userInline = await dispatchCopy(page);
  assert.equal(userInline.defaultPrevented, true);
  assert.equal(userInline.plain, '$x^2 + y^2$');

  // 4. Mixed selection across prose paragraph + display equation preserves paragraph break & TeX
  await page.evaluate(() => {
    const p = document.querySelector('.assistant-markdown p');
    const display = document.querySelectorAll('.assistant-markdown .katex-display')[0];
    const range = document.createRange();
    range.setStartBefore(p);
    range.setEndAfter(display);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const mixedCopy = await dispatchCopy(page);
  assert.equal(mixedCopy.defaultPrevented, true);
  assert.equal(
    mixedCopy.plain,
    `The dispersion is $E = \\hbar\\omega$ where $\\omega(k)$ holds.\n\n$$${displayTex}$$`
  );

  // 5. Table containing inline math preserves tab/row structure and TeX
  await page.evaluate(() => {
    const table = document.querySelector('.assistant-markdown table');
    const range = document.createRange();
    range.selectNodeContents(table);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const tableCopy = await dispatchCopy(page);
  assert.equal(tableCopy.defaultPrevented, true);
  assert.equal(tableCopy.plain, 'mode\tenergy\nA\t$\\epsilon_A$');

  // 6. Plain code block selection with no KaTeX leaves native browser copy untouched
  await page.evaluate(() => {
    const code = document.querySelector('.assistant-markdown pre code');
    const range = document.createRange();
    range.selectNodeContents(code);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const codeCopy = await dispatchCopy(page);
  assert.equal(codeCopy.defaultPrevented, false);

  // 7. Stopping right at offset 0 of an adjacent formula does not pull it in
  await page.evaluate(() => {
    const p = document.querySelector('.assistant-markdown p');
    const katex = p.querySelector('.katex');
    const range = document.createRange();
    range.setStart(p.firstChild, 0);
    range.setEnd(katex, 0);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const boundaryCopy = await dispatchCopy(page);
  assert.equal(boundaryCopy.defaultPrevented, false);
});

test('Electron right-click context menu on a rendered formula copies raw or delimited TeX', {
  skip: !process.env.AGY_TEST_ELECTRON,
}, async (t) => {
  let app;
  const desktopAppDir = process.env.AGY_RENDERER_DIR
    ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR))
    : path.resolve('.');
  const page = await openRenderer(t, {
    desktopAppDir,
    onElectron: async (instance) => {
      app = instance;
      await app.evaluate(({ Menu, clipboard }) => {
        global.copiedTex = [];
        global.texPopupCount = 0;
        Menu.prototype.popup = function () {
          global.texMenu = this;
          global.texPopupCount++;
        };
        clipboard.writeText = (text) => global.copiedTex.push(text);
      });
    },
  });

  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  const text = `Inline $x_i$ and\n\n$$\n${displayTex}\n$$`;
  await page.evaluate((text) => {
    emit({
      type: 'session_update',
      params: { sessionId: 'A', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
    });
  }, text);

  async function waitMenu(count) {
    for (let i = 0; i < 50; i++) {
      if ((await app.evaluate(() => global.texPopupCount)) === count) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('No native TeX context menu appeared');
  }

  const runMenuItems = () =>
    app.evaluate(() => {
      const items = global.texMenu.items.filter((i) => i.type !== 'separator');
      items.forEach((i) => i.click());
      return items.map((i) => i.label);
    });

  await page.locator('.assistant-markdown .katex-display').first().click({ button: 'right' });
  await waitMenu(1);
  assert.deepEqual(await runMenuItems(), ['Copy TeX', 'Copy TeX ($$…$$)', 'Quote Formula']);
  assert.deepEqual(await app.evaluate(() => global.copiedTex), [displayTex, `$$${displayTex}$$`]);

  await page.locator('.assistant-markdown p .katex .katex-html').first().click({ button: 'right' });
  await waitMenu(2);
  assert.deepEqual(await runMenuItems(), ['Copy TeX', 'Copy TeX ($…$)', 'Quote Formula']);
  assert.deepEqual(await app.evaluate(() => global.copiedTex.slice(-2)), ['x_i', '$x_i$']);
});
