const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

const settle = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))));
const distance = port => port.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);

async function openChat(page, lastReply) {
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(last => {
    window.replay = { B: Array.from({ length: 44 }, (_, i) => [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Question ' + i } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: i === 43 ? last :
        'A derivation with $x^2+y^2$ and a result.\n\n' + 'An earlier paragraph.\n\n'.repeat(5) } },
    ]).flat() };
  }, lastReply);
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await page.locator('.tui-user-turn').filter({ hasText: 'Question 43' }).waitFor();
  const port = page.locator('.transcript-scroll');
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  const box = await port.boundingBox();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6);
  return port;
}

async function scrollUpALittle(page, port) {
  assert.ok(await distance(port) < 3, 'starts at latest');
  await page.mouse.wheel(0, -32);
  await page.waitForFunction(() => {
    const el = document.querySelector('.transcript-scroll');
    return el.scrollHeight - el.clientHeight - el.scrollTop >= 20;
  });
}

test('a small upward scroll in an idle chat survives a late layout change', async t => {
  let deliver;
  const page = await openRenderer(t, { prepare: p => p.route('**/api/workspace/image?**', route => {
    deliver = () => route.fulfill({ contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160"/></svg>' });
  }) });
  const port = await openChat(page, 'Last explanation.\n\n![Late plot](plot.svg)');
  const image = port.getByRole('img', { name: 'Late plot' });
  await t.waitFor(() => assert.ok(deliver));
  await scrollUpALittle(page, port);
  // Earlier math can finish rendering above the viewport, changing scrollTop
  // while Chromium correctly keeps the same message in the same place.
  const anchor = port.locator('.tui-user-turn').last();
  const y = () => anchor.evaluate(el => el.getBoundingClientRect().top);
  const beforeImage = await y();
  await deliver();
  await image.evaluate(el => el.decode());
  await settle(page);
  assert.ok(Math.abs((await y()) - beforeImage) < 3, 'loading the plot must not pull the reader down');
  await page.mouse.wheel(0, -640);
  await t.waitFor(async () => assert.ok(await y() > beforeImage + 400));
  await page.getByRole('button', { name: /LATEST/ }).click();
  assert.ok(await distance(port) < 3);
});

test('scrolling away during output pauses following until the reader scrolls back to the end', async t => {
  const page = await openRenderer(t);
  const port = await openChat(page, 'End of the saved chat.');
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Offline streaming fixture');
  await input.press('Enter');
  await page.locator('.app-shell[data-streaming=true]').waitFor();
  const append = text => page.evaluate(text => emit({ type: 'session_update', params: { sessionId: 'B',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } }), text);
  await append('First part.\n\n');
  await port.getByText('First part.', { exact: true }).waitFor();
  await settle(page);
  await scrollUpALittle(page, port);
  await append('A new paragraph.\n\n'.repeat(12) + 'Second part.\n\n');
  await port.getByText('Second part.', { exact: true }).waitFor({ state: 'attached' });
  await settle(page);
  assert.ok(await distance(port) > 150, 'new output must not pull the reader back to latest');
  await page.mouse.wheel(0, 2000);
  await page.waitForFunction(() => !document.querySelector('.jump-bottom-btn'));
  await append('Third part.\n\n'.repeat(8));
  await port.getByText('Third part.', { exact: true }).last().waitFor({ state: 'attached' });
  await settle(page);
  assert.ok(await distance(port) < 3, 'following resumes at the bottom');
});

test('switching chats restores independent reading positions while new output arrives in the background', async t => {
  const page = await openRenderer(t);
  const port = await openChat(page, 'Last reply in B.');
  const select = id => page.locator('.session-item').filter({ hasText: 'Conversation ' + id }).click();
  const output = (sessionId, text) => page.evaluate(({ sessionId, text }) => emit({
    type: 'session_update', params: { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
    } },
  }), { sessionId, text });
  await output('A', Array.from({ length: 100 }, (_, i) => 'A paragraph ' + i + '.').join('\n\n'));
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Keep streaming in B');
  await input.press('Enter');
  await page.locator('.app-shell[data-streaming=true]').waitFor();
  await page.mouse.wheel(0, -2400);
  await page.getByRole('button', { name: /LATEST/ }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.pending-history-text'));
  await settle(page);

  const savedB = await port.evaluate(el => {
    const top = el.getBoundingClientRect().top;
    const row = Array.from(el.querySelectorAll('[data-prompt-id]')).find(r => r.getBoundingClientRect().top >= top);
    return { id: row.dataset.promptId, y: row.getBoundingClientRect().top - top };
  });
  await select('A');
  await port.getByText('A paragraph 99.', { exact: true }).waitFor({ state: 'attached' });
  await settle(page);
  assert.ok(await distance(port) < 3, 'first visit follows latest');
  await output('B', 'Background output.\n\n'.repeat(70));
  const box = await port.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -960);
  await page.getByRole('button', { name: /LATEST/ }).waitFor();
  const savedA = await port.evaluate(el => el.scrollTop);

  await select('B');
  const marker = port.locator('[data-prompt-id="' + savedB.id + '"]');
  await marker.waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('.pending-history-text'));
  await settle(page);
  const y = await marker.evaluate(el => el.getBoundingClientRect().top - el.closest('.transcript-scroll').getBoundingClientRect().top);
  assert.ok(Math.abs(y - savedB.y) < 3, 'same message at same screen position after background output: ' + [savedB.y, y]);
  await page.getByRole('button', { name: /LATEST/ }).click();
  await select('A');
  await settle(page);
  assert.ok(Math.abs((await port.evaluate(el => el.scrollTop)) - savedA) < 3, 'A keeps its own offset inside a long reply');
  await output('B', 'New tail.\n\n'.repeat(25));
  await select('B');
  await settle(page);
  assert.ok(await distance(port) < 3, 'leaving at latest follows the new tail on return');
});

test('a restored prompt jump stays paused and yields immediately to a new scroll gesture', async t => {
  const page = await openRenderer(t, { prepare: p => p.addInitScript(() => {
    window.requestIdleCallback = () => 1; // Keep offscreen history deferred during restoration.
  }) });
  const port = await openChat(page, 'Last reply.');
  const index = page.getByRole('navigation', { name: 'Prompt navigation' });
  const prompt = index.getByRole('button', { name: /^Prompt 25:/ });
  await prompt.click();
  const row = port.locator('.tui-user-turn').nth(24);
  const y = () => row.evaluate(el => el.getBoundingClientRect().top - el.closest('.transcript-scroll').getBoundingClientRect().top);
  await settle(page);
  const before = await y();
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation A' }).click();
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await settle(page);
  assert.ok(Math.abs(await y() - before) < 3);
  assert.equal(await prompt.getAttribute('aria-current'), 'location');
  assert.ok(await port.locator('.pending-history-text').count() > 0);
  const box = await port.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -180);
  await t.waitFor(async () => assert.ok(await y() > before + 140));
  await page.setViewportSize({ width: 1440, height: 800 });
  await settle(page);
  assert.ok(await y() > before + 140, 'a layout change must not pull the reader back to the saved position');
});
