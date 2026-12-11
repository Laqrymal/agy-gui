const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

async function openHistory(t, prompts) {
  const page = await openRenderer(t, {
    prepare: page => page.addInitScript(() => {
      // Make offscreen math stay deferred until the user visits that part of history.
      window.requestIdleCallback = () => 1;
      window.cancelIdleCallback = () => {};
    }),
  });
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(prompts => {
    window.replay = { B: prompts.flatMap((text, index) => [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reply ' + (index + 1) + '\n\n$$\nE_{' + index + '}=0\n$$' } },
    ]) };
  }, prompts);
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await page.locator('.assistant-markdown').last().getByText('Reply ' + prompts.length, { exact: true }).waitFor();
  return page;
}

async function assertLanded(page, row) {
  const handle = await row.elementHandle();
  assert.ok(handle, 'The selected prompt row was not found');
  try {
    await page.waitForFunction(
      (el) => {
        if (document.activeElement !== el) return false;
        const port = el.closest('.transcript-scroll');
        if (!port) return false;
        const rect = el.getBoundingClientRect();
        const portRect = port.getBoundingClientRect();
        const start = rect.top - portRect.top;
        return rect.bottom > portRect.top && start > -rect.height && start < port.clientHeight / 2;
      },
      handle,
      { timeout: 10_000 }
    );
  } catch (err) {
    const diag = await row.evaluate((el) => {
      const port = el.closest('.transcript-scroll');
      const rect = el.getBoundingClientRect();
      const portRect = port?.getBoundingClientRect();
      return {
        isActive: document.activeElement === el,
        activeTag: document.activeElement?.tagName,
        activeClass: document.activeElement?.className,
        start: portRect ? rect.top - portRect.top : null,
        height: rect.height,
        clientHeight: port?.clientHeight ?? null,
        scrollTop: port?.scrollTop ?? null,
        scrollHeight: port?.scrollHeight ?? null,
      };
    });
    throw new Error(`assertLanded failed (${err.message}): ${JSON.stringify(diag)}`);
  }
}

test('the transcript rail previews a prompt and jumps to old, deferred history while a turn streams', async t => {
  const prompts = Array.from({ length: 90 }, (_, i) => 'Question ' + (i + 1) + ': solve $x_' + (i + 1) + '=0$.');
  const page = await openHistory(t, prompts);
  const navigator = page.getByRole('navigation', { name: 'Prompt navigation' });
  await navigator.waitFor({ timeout: 1800 });
  assert.equal(await navigator.getByRole('button', { name: /^Prompt \d+:/ }).count(), 90);
  await navigator.getByRole('button', { name: /^Prompt 90:/ }).hover();
  await navigator.getByRole('tooltip').getByText(prompts[89], { exact: true }).waitFor();
  const first = page.locator('.tui-user-turn').first();
  assert.equal(await first.locator('.pending-history-text').count(), 1);

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Synthetic prompt for the streaming test');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.streaming === 'true');
  await input.fill('Keep this unsent draft');
  const before = await page.evaluate(() => messages.length);
  await navigator.getByRole('button', { name: /^Prompt 1:/ }).click();
  await first.locator('.katex').waitFor();
  await assertLanded(page, first);
  await page.evaluate(() => emit({ type: 'session_update', params: { sessionId: 'B',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Still streaming.\n\n'.repeat(120) } },
  } }));
  await page.locator('.assistant-markdown').last().getByText('Still streaming.', { exact: true }).first().waitFor();
  await assertLanded(page, first);
  const middle = page.locator('.tui-user-turn').nth(46);
  assert.equal(await middle.locator('.pending-history-text').count(), 1);
  await page.keyboard.press('Meta+j');
  const index = page.getByRole('dialog', { name: 'Jump to prompt' });
  const query = index.getByRole('combobox', { name: 'Filter prompts' });
  await query.fill('Question 47:');
  await index.getByRole('option', { name: /Question 47:/ }).waitFor();
  await query.press('Enter');
  await index.waitFor({ state: 'hidden' });
  await middle.locator('.katex').waitFor({ timeout: 10_000 });
  await assertLanded(page, middle);
  assert.equal(await page.evaluate(() => messages.length), before, 'navigation should not send an ACP request');
  assert.equal(await input.inputValue(), 'Keep this unsent draft');

  await page.getByRole('button', { name: /LATEST/ }).click();
  await page.waitForFunction(() => {
    const port = document.querySelector('.transcript-scroll');
    return port.scrollHeight - port.clientHeight - port.scrollTop < 3;
  });
});

test('the searchable prompt index finds full text, uses the keyboard, and dismisses without cancelling a turn', async t => {
  const long = 'Earlier prompt ' + 'filler '.repeat(250) + 'needle beyond the preview';
  const page = await openHistory(t, [long, 'Second prompt: no match', 'A later needle']);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Synthetic test');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.streaming === 'true');
  await input.fill('Do not touch this draft');

  await page.keyboard.press('Meta+j');
  const index = page.getByRole('dialog', { name: 'Jump to prompt' });
  const query = index.getByRole('combobox', { name: 'Filter prompts' });
  await query.fill('needle');
  assert.equal(await index.getByRole('option').count(), 2);
  await query.press('ArrowDown');
  await query.press('Enter');
  await index.waitFor({ state: 'hidden' });
  await assertLanded(page, page.locator('.tui-user-turn').first());
  await page.keyboard.press('Meta+j');
  await query.waitFor();
  await query.press('Escape');
  await index.waitFor({ state: 'hidden' });
  assert.ok(await page.evaluate(() => !messages.some(m => m.type === 'cancel')));
  assert.equal(await input.inputValue(), 'Do not touch this draft');
});
