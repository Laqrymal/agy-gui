const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

test('tok/s Braille sparkline columns align vertically across all rows without space-vs-Braille drift', async (t) => {
  const page = await openRenderer(t, {
    prepare: async (p) => {
      await p.addInitScript(() => {
        window.replay = {
          A: [
            { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Run benchmark' } },
            {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'Benchmark output '.repeat(120) },
            },
          ],
        };
      });
    },
  });

  // Load session A so summarizeLastCompletedTurn seeds a multi-row sparkline silhouette
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  await page.evaluate(() => {
    window.emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done '.repeat(80) } },
      },
    });
    window.emit({ type: 'turn_finished', sessionId: 'A', result: { stopReason: 'end_turn' } });
  });

  // Trigger a completed turn via prompt -> agent chunk -> turn_finished so sparkline has peaks in all 3 rows
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Check sparkline alignment');
  await input.press('Enter');
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'prompt'));
  const promptReq = await page.evaluate(() => window.messages.find((m) => m.type === 'prompt'));

  // Emit chunks so turnTokens > 0 and switch session back to trigger full 3-row silhouette
  await page.evaluate((reqId) => {
    window.emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Token stream '.repeat(150) } },
      },
    });
    window.emit({ type: 'turn_finished', sessionId: 'A', reqId, result: { stopReason: 'end_turn' } });
  }, promptReq.reqId);

  // Switch to B and back to A to render the deterministic 3-row completed turn silhouette
  await expandWorkspace(page, '/fixture');
  await page.getByRole('button', { name: /Conversation B/ }).click();
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_load' && m.sessionId === 'B'));
  await page.getByRole('button', { name: /Conversation A/ }).click();
  await page.waitForFunction(() => {
    const pre = document.querySelector('.btop-graph-open');
    return pre && pre.textContent && pre.textContent.split('\n').length === 3 && /[\u2801-\u28ff]/.test(pre.textContent.split('\n')[0]);
  });

  const metrics = await page.evaluate(() => {
    const pre = document.querySelector('.btop-graph-open');
    const text = pre.textContent || '';
    const lines = text.split('\n');
    const hasAsciiSpace = text.includes(' ');
    const textNode = pre.firstChild;

    // Measure full row widths and the X offset of column 24 (inside the peak burst) on all 3 rows
    const rowOffsets = [0, lines[0].length + 1, lines[0].length + 1 + lines[1].length + 1];
    const rowRects = lines.map((line, r) => {
      const range = document.createRange();
      range.setStart(textNode, rowOffsets[r]);
      range.setEnd(textNode, rowOffsets[r] + line.length);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, width: rect.width };
    });

    const col = 24;
    const colLefts = lines.map((_, r) => {
      const range = document.createRange();
      range.setStart(textNode, rowOffsets[r] + col);
      range.setEnd(textNode, rowOffsets[r] + col + 1);
      return range.getBoundingClientRect().left;
    });

    return {
      lineCount: lines.length,
      lineLengths: lines.map((l) => l.length),
      hasAsciiSpace,
      rowRects,
      colLefts,
    };
  });

  assert.equal(metrics.lineCount, 3);
  assert.deepEqual(metrics.lineLengths, [32, 32, 32]);
  assert.equal(metrics.hasAsciiSpace, false, 'Braille sparkline must use U+2800 blank cells, never ASCII spaces');

  const [w0, w1, w2] = metrics.rowRects.map((r) => r.width);
  assert.ok(Math.abs(w0 - w2) < 0.5, `Row 0 width (${w0}) must match Row 2 width (${w2})`);
  assert.ok(Math.abs(w1 - w2) < 0.5, `Row 1 width (${w1}) must match Row 2 width (${w2})`);

  const [x0, x1, x2] = metrics.colLefts;
  assert.ok(Math.abs(x0 - x2) < 0.5, `Row 0 col 24 left (${x0}) must align with Row 2 (${x2})`);
  assert.ok(Math.abs(x1 - x2) < 0.5, `Row 1 col 24 left (${x1}) must align with Row 2 (${x2})`);
});
