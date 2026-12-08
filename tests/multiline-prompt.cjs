const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

// A correct textarea value alone isn't enough: the original bug clipped the painted caret.
async function paintedCaretHeight(input) {
  const image = await input.screenshot({ caret: 'initial', scale: 'css' });
  return input.evaluate(async (_, png) => {
    const bitmap = new Image();
    bitmap.src = 'data:image/png;base64,' + png;
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const rows = new Set();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > 100 && data[i + 1] > 2 * Math.max(data[i], data[i + 2])) {
        rows.add(Math.floor(i / 4 / canvas.width));
      }
    }
    return rows.size;
  }, image.toString('base64'));
}

test('prompt shows the caret at a wrap boundary, grows for line breaks, and scrolls long drafts', async t => {
  const page = await openRenderer(t);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await page.addStyleTag({ content: `
    .dock-input-field { --active-mode-color: #00ff00; flex: 0 0 60.5ch; font: 12px monospace; }
    .dock-textarea, .dock-cursor-mirror { font: 12px/1.52 monospace; caret-animation: manual; }
  ` });
  await input.fill('Short');
  const oneLine = (await input.boundingBox()).height;
  const fullCaret = await paintedCaretHeight(input);
  assert.ok(fullCaret >= 10);
  const first = 'x'.repeat(60);
  await input.fill(first);
  assert.ok(await paintedCaretHeight(input) >= fullCaret - 1, 'whole caret at the right edge');
  await input.press('Shift+Enter');
  assert.equal(await input.inputValue(), first + '\n');
  assert.ok((await input.boundingBox()).height > oneLine + 8);
  assert.ok(await paintedCaretHeight(input) >= fullCaret - 1, 'whole caret on the empty second line');
  await page.keyboard.insertText('Second line');
  await input.press('Enter');
  await page.waitForFunction(() => window.messages.some(m => m.type === 'prompt'));
  assert.equal(await page.evaluate(() => messages.find(m => m.type === 'prompt').prompt[0].text), first + '\nSecond line');
  assert.equal((await input.boundingBox()).height, oneLine);
  await input.fill('soft wrap '.repeat(30));
  assert.ok((await input.boundingBox()).height > oneLine * 2);
  await input.fill(Array.from({ length: 25 }, (_, i) => 'Line ' + i).join('\n'));
  await input.press('Shift+Enter');
  const { top, box, content } = await input.evaluate(el => ({ top: el.scrollTop, box: el.clientHeight, content: el.scrollHeight }));
  assert.ok(content > box && top > 0, 'long draft scrolls inside the editor');
  assert.equal(await input.evaluate(el => el.selectionEnd === el.value.length), true);
  assert.ok(await paintedCaretHeight(input) >= fullCaret - 1, 'whole caret after scrolling');
});
