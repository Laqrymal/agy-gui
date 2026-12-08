const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('thinking block streams line-by-line with CLI animation, auto-scrolls to bottom, and respects manual scroll-up', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Analyze long thinking trace');
  await input.press('Enter');

  const emitThought = (text) =>
    page.evaluate((chunk) => {
      window.emit({
        type: 'session_update',
        params: {
          sessionId: 'A',
          update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: chunk } },
        },
      });
    }, text);

  // Send a large 28-line thinking dump (well over 320px max-height)
  const batch1 = Array.from({ length: 28 }, (_, i) => `Step ${String(i + 1).padStart(2, '0')}: inspecting symbol table and dependency graph`).join('\n') + '\n';
  await emitThought(batch1);

  const content = page.locator('.tui-thinking .thinking-content').first();
  await content.waitFor({ state: 'visible' });

  // Immediately after emission, pacing reveals lines progressively rather than dumping all 28 at once
  const initialCount = await content.locator('.thinking-stream-line').count();
  assert.ok(initialCount >= 1 && initialCount < 20, `expected progressive line reveal, saw ${initialCount} lines immediately`);

  // Wait for all 28 lines to finish streaming out
  await page.waitForFunction(() => {
    const el = document.querySelector('.tui-thinking .thinking-content');
    return el && el.textContent.includes('Step 28:');
  });

  // Verify the thinking box overflowed 320px and automatically scrolled to the bottom
  const bottomMetrics = await content.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollTop: el.scrollTop,
    remaining: el.scrollHeight - el.clientHeight - el.scrollTop,
  }));
  assert.ok(bottomMetrics.scrollHeight > bottomMetrics.clientHeight + 50, 'thinking block should overflow 320px');
  assert.ok(bottomMetrics.remaining <= 4, `thinking block should auto-scroll to bottom (remaining=${bottomMetrics.remaining})`);

  // User scrolls up manually -> subsequent thinking lines must NOT yank them back down
  await content.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
  });
  await emitThought('Step 29: extra reasoning line while reader is scrolled up\nStep 30: another line\n');
  await page.waitForFunction(() => {
    const el = document.querySelector('.tui-thinking .thinking-content');
    return el && el.textContent.includes('Step 30:');
  });
  const topWhileReading = await content.evaluate((el) => el.scrollTop);
  assert.ok(topWhileReading <= 5, `manual scroll-up should pause auto-follow (scrollTop=${topWhileReading})`);

  // Scrolling back down to bottom re-engages auto-follow for future lines
  await content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event('scroll'));
  });
  await emitThought('Step 31: resumed tail follow\nStep 32: final line\n');
  await page.waitForFunction(() => {
    const el = document.querySelector('.tui-thinking .thinking-content');
    return el && el.textContent.includes('Step 32:');
  });
  const resumedRemaining = await content.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  assert.ok(resumedRemaining <= 4, `auto-follow should resume at bottom (remaining=${resumedRemaining})`);

  // When assistant response begins, thinking folds and expanding shows complete plain text (zero animated spans)
  await page.evaluate(() => {
    window.emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } },
      },
    });
  });
  await page.locator('.tui-thinking button[aria-expanded="false"]').first().waitFor();
  await page.locator('.tui-thinking button').first().click();
  await page.locator('.tui-thinking button[aria-expanded="true"]').first().waitFor();
  assert.equal(await content.locator('.thinking-stream-line').count(), 0);
  assert.ok((await content.textContent()).includes('Step 32: final line'));
});
