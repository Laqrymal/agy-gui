const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { openRenderer } = require('./renderer-fixture.cjs');

const displayTex = String.raw`\omega(k)=\sqrt{c^2k^2+\omega_p^2}`;

test('users can quote multiple text and formula selections, comment on each, and send a structured prompt', async (t) => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Derive dispersion');
  await input.press('Enter');
  const req = await page.waitForFunction(() => messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();

  const reply = [
    'The mode obeys $E = \\hbar\\omega$ in vacuum.',
    '$$\n' + displayTex + '\n$$',
    'Notice the cutoff at $\\omega_p$.',
  ].join('\n\n');

  await page.evaluate(({ reply, reqId }) => {
    emit({
      type: 'session_update',
      params: { sessionId: 'A', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } } },
    });
    emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  }, { reply, reqId });

  await page.locator('.assistant-markdown .katex-display').waitFor();

  // 1. Select part of the display equation and click the floating Quote button.
  await page.evaluate(() => {
    const display = document.querySelector('.assistant-markdown .katex-display');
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

  const quoteBtn = page.locator('.selection-quote-btn');
  await quoteBtn.waitFor();
  await quoteBtn.click();

  // First quote card appears with rendered KaTeX and auto-focused comment box.
  const cards = page.locator('.dock-quote-card');
  assert.equal(await cards.count(), 1);
  assert.equal(await cards.first().locator('.katex').count(), 1);
  const comment1 = page.getByRole('textbox', { name: 'Comment for quote 1' });
  await comment1.fill('Check the plasma frequency term.');

  // 2. Select prose + inline formula in the first paragraph and quote via shortcut (Meta+Shift+Q).
  await page.evaluate(() => {
    const p = document.querySelector('.assistant-markdown p');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.locator('.selection-quote-btn').waitFor();
  await page.keyboard.press('Meta+Shift+q');

  assert.equal(await cards.count(), 2);
  const comment2 = page.getByRole('textbox', { name: 'Comment for quote 2' });
  await comment2.fill('Does this hold in a medium?');

  // 3. Add a third quote, then remove it to verify per-quote removal.
  await page.evaluate(() => {
    const ps = document.querySelectorAll('.assistant-markdown p');
    const range = document.createRange();
    range.selectNodeContents(ps[1]);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.locator('.selection-quote-btn').waitFor();
  await page.locator('.selection-quote-btn').click();
  assert.equal(await cards.count(), 3);
  await page.getByRole('button', { name: 'Remove quote 3' }).click();
  assert.equal(await cards.count(), 2);

  // 4. Add an overall message and submit.
  await input.fill('Please address both points.');
  await input.press('Enter');

  await page.waitForFunction(() => messages.filter((m) => m.type === 'prompt').length === 2);
  const sentPrompt = await page.evaluate(() => {
    const p = messages.filter((m) => m.type === 'prompt').at(-1);
    return p.prompt.find((part) => part.type === 'text')?.text;
  });

  assert.equal(
    sentPrompt,
    [
      `> $$${displayTex}$$\nCheck the plasma frequency term.`,
      '> The mode obeys $E = \\hbar\\omega$ in vacuum.\nDoes this hold in a medium?',
      'Please address both points.',
    ].join('\n\n')
  );

  // Quote tray clears after sending and the sent user turn renders blockquote rails + KaTeX.
  assert.equal(await cards.count(), 0);
  const sentTurn = page.locator('.tui-user-turn').last();
  assert.equal(await sentTurn.locator('.user-quote-block').count(), 2);
  assert.ok((await sentTurn.locator('.user-quote-block .katex').count()) >= 2);
});

test('Electron right-click menus support Quote Formula and Quote Selection', {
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
      await app.evaluate(({ Menu }) => {
        global.quoteMenuCount = 0;
        Menu.prototype.popup = function () {
          global.lastQuoteMenu = this;
          global.quoteMenuCount++;
        };
      });
    },
  });

  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  await page.evaluate((displayTex) => {
    emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `Intro with $k$.\n\n$$\n${displayTex}\n$$` },
        },
      },
    });
  }, displayTex);

  async function waitMenu(n) {
    for (let i = 0; i < 50; i++) {
      if ((await app.evaluate(() => global.quoteMenuCount)) === n) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('Expected native menu popup');
  }

  // Right-click display equation -> Quote Formula
  await page.locator('.assistant-markdown .katex-display').first().click({ button: 'right' });
  await waitMenu(1);
  await app.evaluate(() => {
    const item = global.lastQuoteMenu.items.find((i) => i.label === 'Quote Formula');
    if (!item) throw Error('Missing Quote Formula item');
    item.click();
  });
  await page.locator('.dock-quote-card').first().waitFor();
  assert.equal(await page.locator('.dock-quote-card').count(), 1);

  // Select plain text + inline formula, right-click -> Quote Selection
  await page.evaluate(() => {
    const p = document.querySelector('.assistant-markdown p');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.locator('.assistant-markdown p').first().click({ button: 'right', position: { x: 8, y: 8 } });
  await waitMenu(2);
  await app.evaluate(() => {
    const item = global.lastQuoteMenu.items.find((i) => i.label === 'Quote Selection');
    if (!item) throw Error('Missing Quote Selection item');
    item.click();
  });
  await page.waitForFunction(() => document.querySelectorAll('.dock-quote-card').length === 2);

  // Send with quotes only (no main input text) using Enter inside Quote 2's comment box
  const comment2 = page.getByRole('textbox', { name: 'Comment for quote 2' });
  await comment2.fill('Explain $k$');
  await comment2.press('Enter');
  await page.waitForFunction(() => messages.some((m) => m.type === 'prompt'));
  const sent = await page.evaluate(() => messages.find((m) => m.type === 'prompt').prompt[0].text);
  assert.equal(sent, `> $$${displayTex}$$\n\n> Intro with $k$.\nExplain $k$`);
});
