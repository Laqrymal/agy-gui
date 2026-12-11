const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

const SEND_ANIMATIONS = [
  'dock-caret-kick',
  'dock-ghost-lift',
  'dock-beam-sweep',
  'user-turn-land',
  'user-turn-sweep',
  'user-turn-rail',
  'user-glyph-bloom',
];

test('sending a prompt runs the uplink animation once and settles idle', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  await input.fill('Derive the dispersion relation\nwith a second line');
  await input.press('Enter');

  // Dock: caret kick, ghost of the first line lifting off, and the beam on the rule.
  const ghost = page.locator('.dock-launch-ghost');
  await ghost.waitFor({ state: 'attached' });
  assert.equal(await ghost.innerText(), 'Derive the dispersion relation');
  assert.equal(await input.inputValue(), '', 'textarea is cleared immediately');
  assert.equal(await page.locator('.dock-transmit-beam-head').count(), 1);
  assert.equal(await page.locator('.dock-caret-glyph[data-kick=true]').count(), 1);

  // Transcript: the new prompt lands.
  const turn = page.locator('.tui-user-turn').last();
  await page.locator('.tui-user-turn[data-landing]').waitFor({ state: 'attached' });
  assert.equal(await turn.evaluate((el) => getComputedStyle(el).animationName), 'user-turn-land');

  // Everything ends and is removed; no lingering send animations.
  await page.waitForFunction(() => !document.querySelector('.dock-launch-ghost, .dock-transmit-beam, .tui-user-turn[data-landing]'));
  await page.waitForFunction(
    (names) => !document.getAnimations().some((a) => names.includes(a.animationName) && a.playState === 'running'),
    SEND_ANIMATIONS
  );

  // Typing while/after the animation still works.
  await input.fill('next draft');
  assert.equal(await input.inputValue(), 'next draft');
});

test('local commands, history replay, and session switches never play the send animation', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  await input.fill('/fx full');
  await input.press('Enter');
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.dock-launch-ghost').count(), 0);
  assert.equal(await page.locator('.dock-transmit-beam').count(), 0);
  assert.equal(await page.evaluate(() => messages.filter((m) => m.type === 'prompt').length), 0);

  await page.evaluate(() => {
    window.replay = {
      B: [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Old prompt' } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Old reply' } },
      ],
    };
  });
  await expandWorkspace(page, '/fixture');
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  await page.getByText('Old reply', { exact: true }).waitFor();
  assert.equal(await page.locator('.tui-user-turn[data-landing]').count(), 0);
});

test('reduced motion sends without ghost, beam, or landing overlays', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'reduce' });
  await page.waitForFunction(() => messages.some((m) => m.type === 'session_new'));
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Quiet send');
  await input.press('Enter');
  await page.locator('.tui-user-turn').filter({ hasText: 'Quiet send' }).waitFor();
  const hidden = await page.evaluate(() => {
    const ghost = document.querySelector('.dock-launch-ghost');
    const beam = document.querySelector('.dock-transmit-beam');
    return {
      ghost: !ghost || getComputedStyle(ghost).display === 'none',
      beam: !beam || getComputedStyle(beam).display === 'none',
    };
  });
  assert.deepEqual(hidden, { ghost: true, beam: true });
});
