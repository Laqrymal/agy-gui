const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer } = require('./renderer-fixture.cjs');

test('BlossomSpinner keeps an identical vertical and horizontal center across animation frames', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  await input.fill('Check spinner alignment');
  await input.press('Enter');
  const req = await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId });

  const spinner = page.locator('.tui-activity-row .tty-blossom-spinner');
  await spinner.waitFor({ state: 'visible' });
  // Wait for the initial tty-line-in row entrance animation to settle before sampling frames.
  await page.waitForFunction(() => {
    const row = document.querySelector('.tui-activity-row');
    return Boolean(row) && row.getAnimations().every((a) => a.playState === 'finished');
  });

  const samples = [];
  const seenFrames = new Set();
  for (let i = 0; i < 8 && seenFrames.size < 4; i++) {
    const sample = await spinner.evaluate((el) => {
      const row = el.closest('.tui-activity-row');
      const rowRect = row ? row.getBoundingClientRect() : null;
      const rect = el.getBoundingClientRect();
      const svg = el.querySelector('svg');
      const svgRect = svg ? svg.getBoundingClientRect() : null;
      const bbox = svg ? svg.getBBox() : null;
      return {
        frame: el.getAttribute('data-frame'),
        rowTop: rowRect?.top ?? null,
        rowHeight: rowRect?.height ?? null,
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        svgTop: svgRect?.top ?? null,
        svgHeight: svgRect?.height ?? null,
        bboxCenterX: bbox ? bbox.x + bbox.width / 2 : null,
        bboxCenterY: bbox ? bbox.y + bbox.height / 2 : null,
      };
    });
    samples.push(sample);
    seenFrames.add(sample.frame);
    await page.waitForTimeout(300);
  }

  assert.ok(seenFrames.size >= 3, `Expected spinner to advance across frames, saw: ${[...seenFrames].join(',')}`);
  const first = samples[0];
  assert.equal(first.width, 14);
  assert.equal(first.height, 14);
  for (const s of samples) {
    assert.ok(Math.abs(s.top - first.top) < 0.1, `Spinner vertical shift detected: ${JSON.stringify(samples)}`);
    assert.ok(Math.abs(s.left - first.left) < 0.1, `Spinner horizontal shift detected: ${s.left} vs ${first.left}`);
    assert.ok(Math.abs(s.svgTop - first.svgTop) < 0.1, `SVG vertical shift detected: ${s.svgTop} vs ${first.svgTop}`);
    assert.ok(Math.abs(s.bboxCenterX - 7) < 0.05, `SVG glyph center X off-axis: ${s.bboxCenterX}`);
    assert.ok(Math.abs(s.bboxCenterY - 7) < 0.05, `SVG glyph center Y off-axis: ${s.bboxCenterY}`);
  }
});

test('BlossomSpinner renders a clean static bloom under reduced motion', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'reduce' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  await input.fill('Reduced motion check');
  await input.press('Enter');
  const req = await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId });

  const spinner = page.locator('.tui-activity-row .tty-blossom-spinner');
  await spinner.waitFor({ state: 'visible' });
  // Wait for the initial tty-line-in row entrance animation to settle before sampling frames.
  await page.waitForFunction(() => {
    const row = document.querySelector('.tui-activity-row');
    return Boolean(row) && row.getAnimations().every((a) => a.playState === 'finished');
  });
  assert.equal(await spinner.getAttribute('data-frame'), '4');
});
