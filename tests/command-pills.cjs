const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('skills, workflow commands, and TUI commands render distinct color-coded animated pills in the send box', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));

  // Inject available_commands_update containing built-in workflow commands + discovered skills
  await page.evaluate(() => {
    window.emit({
      type: 'session_update',
      params: {
        sessionId: 'A',
        update: {
          sessionUpdate: 'available_commands_update',
          availableCommands: [
            { name: 'swarm', description: 'Run a swarm of parallel workers.' },
            { name: 'plan', description: 'Plan carefully before executing a task.' },
            { name: 'whitepaper', description: 'Creates professional PDF whitepapers from Markdown files.' },
            { name: 'impeccable', description: 'Design, polish, and audit frontend interfaces.' },
          ],
        },
      },
    });
  });

  const input = page.getByRole('textbox', { name: 'Prompt input' });

  // 1. Slash menu shows distinct color-coded badges for SKILL, CMD, and TUI
  await input.fill('/wh');
  const menu = page.locator('.tui-floating-menu');
  await menu.waitFor({ state: 'visible' });
  const skillBadge = menu.locator('.menu-badge[data-kind="skill"]');
  assert.equal(await skillBadge.count(), 1);
  assert.match(await skillBadge.textContent(), /SKILL/);

  // Pick /whitepaper -> renders violet SKILL chip in send box and clears textarea
  await input.press('Enter');
  const skillChip = page.locator('.dock-cmd-chip[data-kind="skill"]');
  await skillChip.waitFor({ state: 'visible' });
  assert.match(await skillChip.textContent(), /SKILL/);
  assert.match(await skillChip.textContent(), /\/whitepaper/);
  assert.equal(await input.inputValue(), '');

  // 2. Pick /swarm from SlashMenu -> renders orange CMD chip alongside SKILL chip
  await input.fill('/sw');
  await menu.waitFor({ state: 'visible' });
  assert.equal(await menu.locator('.menu-badge[data-kind="command"]').count(), 1);
  await input.press('Enter');
  const cmdChip = page.locator('.dock-cmd-chip[data-kind="command"]');
  await cmdChip.waitFor({ state: 'visible' });
  assert.match(await cmdChip.textContent(), /CMD/);
  assert.match(await cmdChip.textContent(), /\/swarm/);

  // 3. Pick parameterized TUI command /theme -> renders green TUI chip
  await input.fill('/th');
  await menu.waitFor({ state: 'visible' });
  const activeTuiOption = menu.locator('.floating-menu-item[data-active="true"]');
  assert.equal(await activeTuiOption.getAttribute('data-kind'), 'tui');
  assert.match(await activeTuiOption.textContent(), /\/theme/);
  await input.press('Enter');
  const tuiChip = page.locator('.dock-cmd-chip[data-kind="tui"]');
  await tuiChip.waitFor({ state: 'visible' });
  assert.match(await tuiChip.textContent(), /TUI/);
  assert.match(await tuiChip.textContent(), /\/theme/);

  // Verify the 3 label categories have 3 distinct computed accent colors
  const colors = await page.evaluate(() => {
    const pick = (kind) => {
      const el = document.querySelector(`.dock-cmd-chip[data-kind="${kind}"] .dock-cmd-tag`);
      return el ? getComputedStyle(el).color : null;
    };
    return { skill: pick('skill'), command: pick('command'), tui: pick('tui') };
  });
  assert.ok(colors.skill && colors.command && colors.tui);
  assert.notEqual(colors.skill, colors.command);
  assert.notEqual(colors.skill, colors.tui);
  assert.notEqual(colors.command, colors.tui);

  // 4. Re-selecting /whitepaper does not duplicate; triggers ping flash
  await input.fill('/whitepaper ');
  assert.equal(await page.locator('.dock-cmd-chip').count(), 3);
  assert.equal(await page.locator('.dock-cmd-chip[data-kind="skill"] .dock-cmd-ping').count(), 1);

  // 5. Clicking × triggers delete animation (data-killing="true") and removes /theme
  await page.getByRole('button', { name: 'Remove /theme' }).click();
  await page.waitForFunction(
    () => document.querySelector('.dock-cmd-chip[data-kind="tui"]')?.dataset.killing === 'true',
  );
  await tuiChip.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.dock-cmd-chip').count(), 2);

  // 6. Pressing Backspace at caret 0 animates and removes last chip (/swarm)
  await input.focus();
  await input.press('Backspace');
  await page.waitForFunction(
    () => document.querySelector('.dock-cmd-chip[data-kind="command"]')?.dataset.killing === 'true',
  );
  await cmdChip.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.dock-cmd-chip').count(), 1);

  // 7. Typing `/impeccable ` auto-promotes a second skill chip and preserves trailing text
  await input.fill('/impeccable Polish the dashboard');
  assert.equal(await page.locator('.dock-cmd-chip[data-kind="skill"]').count(), 2);
  assert.equal(await input.inputValue(), 'Polish the dashboard');

  // 8. Submitting serializes chips + prompt text in order and clears chips
  await input.press('Enter');
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'prompt'));
  const sentText = await page.evaluate(() => {
    const p = window.messages.find((m) => m.type === 'prompt');
    return p?.prompt?.[0]?.text || '';
  });
  assert.equal(sentText, '/whitepaper /impeccable Polish the dashboard');
  assert.equal(await page.locator('.dock-cmd-chip').count(), 0);
  assert.equal(await input.inputValue(), '');

  // 9. Typing `/` in the middle of text opens SlashMenu, keeps surrounding text, and Escape dismisses without erasing
  await input.fill('Please check https://example.com and src/App.tsx');
  assert.equal(await menu.count(), 0, 'URLs and inline file paths must not trigger SlashMenu');

  await input.fill('Please polish this /im');
  await menu.waitFor({ state: 'visible' });
  await input.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await input.inputValue(), 'Please polish this /im', 'Escape on mid-text slash must preserve draft');

  await input.type('p');
  await menu.waitFor({ state: 'visible' });
  await input.press('Enter');
  await page.locator('.dock-cmd-chip[data-kind="skill"]').waitFor({ state: 'visible' });
  assert.match(await page.locator('.dock-cmd-chip[data-kind="skill"]').textContent(), /\/impeccable/);
  assert.equal(await input.inputValue(), 'Please polish this ');

  // Typing a known skill + space mid-sentence auto-promotes it while preserving text
  await input.type('/whitepaper ');
  assert.equal(await page.locator('.dock-cmd-chip[data-kind="skill"]').count(), 2);
  assert.equal(await input.inputValue(), 'Please polish this ');
});
