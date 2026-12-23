const assert = require('node:assert/strict');
const test = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('ARASAKA theme activates cleanly with pure matte-black spine, Katana input underline, and zero leakage into obsidian-amber', async (t) => {
  const page = await openRenderer(t, { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const update = (body) => emit({ type: 'session_update', params: { sessionId: 'A', update: body } });
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  // Default theme must NOT render Arasaka-only structural elements
  assert.equal(await page.locator('.arasaka-spine').count(), 0);
  assert.equal(await page.locator('.arasaka-horizon').count(), 0);

  // Switch via /theme arasaka
  await input.fill('/theme arasaka');
  await input.press('Enter');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'arasaka');

  // Verify spine, brand wordmark, Katana `//` prompt glyph, Arasaka welcome stage, breathing Mon backdrop, no Chinese watermark, and pure neutral black bg
  assert.equal(await page.locator('.arasaka-spine').count(), 1);
  assert.equal(await page.locator('.arasaka-spine-kanji').count(), 0, 'ARASAKA spine should not render Chinese watermark text');
  assert.equal(await page.locator('.arasaka-wordmark').count(), 1);
  assert.equal(await page.locator('.arasaka-gemini-backdrop .arasaka-backdrop-arcs').count(), 1);
  assert.equal(await page.locator('.arasaka-gemini-backdrop .arasaka-backdrop-mon').count(), 1);
  const backdropBox = await page.locator('.arasaka-gemini-backdrop').boundingBox();
  assert.ok(
    backdropBox && backdropBox.width > 140 && backdropBox.height > 140,
    `ARASAKA Gemini backdrop must render with visible dimensions (got ${JSON.stringify(backdropBox)})`
  );
  const inspectorWatermark = await page.evaluate(() => {
    const el = document.querySelector('#inspector-sidebar');
    return el ? getComputedStyle(el, '::after').content : 'none';
  });
  assert.equal(inspectorWatermark, 'none', 'ARASAKA right HUD should not render Chinese watermark text');
  assert.equal((await page.locator('.dock-caret-glyph').innerText()).trim(), '//');
  assert.equal(await page.locator('.arasaka-braille-logo').count(), 1, 'ARASAKA welcome banner should render the official Braille logo');
  const logoFit = await page.evaluate(() => {
    const logo = document.querySelector('.arasaka-braille-logo');
    const row = document.querySelector('.welcome-ascii-row');
    return {
      text: logo?.textContent || '',
      fits: logo && row ? logo.scrollWidth <= row.clientWidth + 1 : false,
    };
  });
  assert.ok(logoFit.text.includes('⣿') && !logoFit.text.includes('▄▄▄'), 'ARASAKA should replace pixel AGY with the Braille Arasaka logo');
  assert.ok(logoFit.fits, 'ARASAKA Braille logo should fit inside the welcome banner without horizontal overflow');
  assert.ok(
    (await page.locator('.arasaka-stage-caption').innerText()).toLowerCase().includes('01/12'),
    'ARASAKA welcome screen should show the 12-stage Arasaka ASCII deck'
  );
  await page.locator('.welcome-stage-canvas').click();
  assert.ok(
    (await page.locator('.arasaka-stage-caption').innerText()).toLowerCase().includes('02/12'),
    'Clicking ARASAKA welcome stage should cycle through Arasaka ASCII animations'
  );
  assert.ok(
    (await page.locator('.arasaka-hud-sec-label').first().innerText()).includes('ARASAKA MON'),
    'ARASAKA upper-right HUD should lead with the 3D Arasaka Mon sculpture'
  );
  assert.equal(await page.locator('.observatory-open .cytus-scanline').count(), 0, 'ARASAKA should remove the scan line over the right-panel animation');
  assert.equal(await page.locator('.observatory-open .sculpture-row[data-lit="peak"]').count(), 0, 'ARASAKA should not render a moving peak highlight band');
  await page.locator('.sculpture-open-canvas').click();
  await page.waitForFunction(() => !document.querySelector('.arasaka-hud-sec-label')?.textContent?.includes('ARASAKA MON'));

  const colors = await page.evaluate(() => {
    const shellBg = getComputedStyle(document.querySelector('.app-shell')).backgroundColor;
    const dockBg = getComputedStyle(document.querySelector('.tui-dock-wrapper')).backgroundColor;
    return { shellBg, dockBg };
  });
  assert.equal(colors.shellBg, 'rgb(5, 5, 5)', 'ARASAKA canvas must be pure neutral matte black');

  // Send a directive and verify horizon header + borderless math + razor gauges
  await input.fill('Verify Arasaka telemetry dispersion.');
  await input.press('Enter');
  const req = await (await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'))).jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId: req.reqId });
  await page.waitForSelector('.tty-blossom-spinner .arasaka-dots-spinner');
  const spinnerCheck = await page.evaluate(() => {
    const dots = document.querySelector('.tty-blossom-spinner .arasaka-dots-spinner');
    const blossom = document.querySelector('.tty-blossom-spinner .blossom-glyph');
    const activeRow = document.querySelector('.session-item[data-active="true"]');
    const spinner = document.querySelector('.tui-activity-row .tty-blossom-spinner');
    const userLeft = document.querySelector('.tui-user-turn')?.getBoundingClientRect().left;
    const spinnerRailDelta =
      spinner && userLeft !== undefined
        ? Math.abs(spinner.getBoundingClientRect().left + spinner.getBoundingClientRect().width / 2 - (userLeft + 1))
        : null;
    return {
      dotsDisplay: dots ? getComputedStyle(dots).display : null,
      dotCount: dots ? dots.querySelectorAll('circle').length : 0,
      blossomDisplay: blossom ? getComputedStyle(blossom).display : null,
      activeClipPath: activeRow ? getComputedStyle(activeRow).clipPath : 'none',
      spinnerRailDelta,
    };
  });
  assert.notEqual(spinnerCheck.dotsDisplay, 'none', 'ARASAKA should render the 6-dot Braille spinner');
  assert.equal(spinnerCheck.dotCount, 6, 'ARASAKA spinner should have 6 dots in a 2x3 rectangle');
  assert.equal(spinnerCheck.blossomDisplay, 'none', 'ARASAKA should hide the blossom wheel');
  assert.equal(spinnerCheck.activeClipPath, 'none', 'Active session row must not clip-path its RUN/ASK badges');
  assert.ok(
    spinnerCheck.spinnerRailDelta !== null && spinnerCheck.spinnerRailDelta < 0.5,
    `Active spinner must align with the 14px rail (delta=${spinnerCheck.spinnerRailDelta})`
  );
  await update({
    sessionUpdate: 'tool_call',
    toolCallId: 'tc_ar_1',
    name: 'write_file',
    status: 'in_progress',
    content: [{ type: 'diff', path: 'arasaka.css', newText: 'ok' }],
  });
  await page.waitForSelector('.tool-status-glyph[data-status="in_progress"]');
  const runToolColor = await page.locator('.tool-status-glyph[data-status="in_progress"]').evaluate((el) => getComputedStyle(el).color);
  assert.equal(runToolColor, 'rgb(220, 30, 50)', 'ARASAKA running tool dot should be vivid crimson');

  await update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'tc_ar_1',
    status: 'completed',
  });
  await page.waitForSelector('.tool-status-glyph[data-status="completed"]');
  const doneToolColor = await page.locator('.tool-status-glyph[data-status="completed"]').evaluate((el) => getComputedStyle(el).color);
  assert.equal(doneToolColor, 'rgb(212, 212, 212)', 'ARASAKA completed tool dot should be silver');

  await update({ sessionUpdate: 'usage_update', used: 248_400, size: 1_048_576 });
  await update({
    sessionUpdate: 'agent_message_chunk',
    content: {
      type: 'text',
      text: '### Telemetry Check\n\n$$\\omega(q) = \\sqrt{\\frac{\\kappa}{\\rho} q^4 + \\gamma q^2}$$\n',
    },
  });
  await emit({
    type: 'turn_finished',
    sessionId: 'A',
    reqId: req.reqId,
    result: { stopReason: 'end_turn', usage: { outputTokens: 120, thoughtTokens: 30 } },
  });
  await page.waitForSelector('.arasaka-horizon');
  await page.waitForFunction(() =>
    document.querySelector('.arasaka-gauge-btn[data-meter="ctx"]')?.textContent?.includes('23.7%')
  );
  await page.waitForFunction(() => {
    const val = document.querySelector('.tps-readout-val')?.textContent?.trim();
    return Boolean(val && parseFloat(val) > 0);
  });

  assert.equal(await page.locator('.arasaka-horizon').count(), 1);
  assert.ok((await page.locator('.arasaka-gauge-btn[data-meter="ctx"]').innerText()).includes('23.7%'));

  // Verify razor gauge fill actually renders with real non-zero box width & height
  const gaugeRect = await page.locator('.arasaka-gauge-btn[data-meter="ctx"] .arasaka-gauge-fill').boundingBox();
  assert.ok(gaugeRect && gaugeRect.width > 10 && gaugeRect.height >= 2, 'ARASAKA gauge fill must render with non-zero dimensions');
  // Verify the vertical crimson trace line is centered under the assistant diamond
  // and aligned with the user message banner's 2px crimson left border and turn-process chevron.
  const railDelta = await page.evaluate(() => {
    const turn = document.querySelector('.tui-assistant-turn');
    const bullet = turn?.querySelector('.assistant-bullet');
    const user = document.querySelector('.tui-user-turn');
    const tpChevron = document.querySelector('.turn-process-chevron');
    if (!turn || !bullet || !user) return null;
    const turnRect = turn.getBoundingClientRect();
    const bulletRect = bullet.getBoundingClientRect();
    const userRect = user.getBoundingClientRect();
    const bulletCenterX = bulletRect.left + bulletRect.width / 2 - turnRect.left;
    const beforeLeft = parseFloat(getComputedStyle(turn, '::before').left);
    const userBorderCenterX = userRect.left + 1 - turnRect.left;
    const tpDelta = tpChevron
      ? Math.abs(tpChevron.getBoundingClientRect().left + tpChevron.getBoundingClientRect().width / 2 - turnRect.left - bulletCenterX)
      : 0;
    return {
      rail: Math.abs(bulletCenterX - beforeLeft),
      userBorder: Math.abs(bulletCenterX - userBorderCenterX),
      tpDelta,
    };
  });
  assert.ok(railDelta !== null && railDelta.rail < 0.25, `Vertical rail must align with diamond center (delta=${railDelta?.rail})`);
  assert.ok(railDelta !== null && railDelta.userBorder < 0.5, `User message red border must align with diamond/rail center (delta=${railDelta?.userBorder})`);
  assert.ok(railDelta !== null && railDelta.tpDelta < 0.5, `Turn-process chevron must align with diamond/rail center (delta=${railDelta?.tpDelta})`);

  // Verify user text, input box, and assistant replies obey --font-size-base
  const fontSizes = await page.evaluate(() => {
    document.documentElement.style.setProperty('--font-size-base', '12px');
    const userText = document.querySelector('.tui-user-text');
    const textarea = document.querySelector('.dock-textarea');
    const assistant = document.querySelector('.assistant-markdown');
    return {
      user: userText ? getComputedStyle(userText).fontSize : null,
      input: textarea ? getComputedStyle(textarea).fontSize : null,
      assistant: assistant ? getComputedStyle(assistant).fontSize : null,
    };
  });
  assert.equal(fontSizes.user, '12px', 'ARASAKA user message text must obey --font-size-base');
  assert.equal(fontSizes.input, '12px', 'ARASAKA input box must obey --font-size-base');
  assert.equal(fontSizes.assistant, '12px', 'ARASAKA assistant text must obey --font-size-base');

  // Verify placeholder leaves leading space for the hollow block cursor
  const placeholder = await input.getAttribute('placeholder');
  assert.ok(placeholder && placeholder.startsWith('  '), 'ARASAKA placeholder must preserve leading spaces for the block cursor');

  // Verify all modes share the same unified crimson color (no per-mode rainbow colors)
  const modeColors = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return ['--mode-default', '--mode-accept-edits', '--mode-auto', '--mode-plan'].map((k) =>
      cs.getPropertyValue(k).trim().toLowerCase()
    );
  });
  assert.equal(new Set(modeColors).size, 1, 'All ARASAKA modes should share one unified crimson color');

  // Verify the 4 thinking effort levels map to 4 distinct crimson shades
  const effortColors = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return ['--effort-0', '--effort-1', '--effort-2', '--effort-3'].map((k) =>
      cs.getPropertyValue(k).trim().toLowerCase()
    );
  });
  assert.equal(new Set(effortColors).size, 4, 'All 4 ARASAKA effort levels must have distinct crimson shades');

  // Verify mode button text stays readable (bright white on dark red) when hovered
  const modeBtn = page.locator('.status-mode-btn');
  await modeBtn.hover();
  const hoverStyle = await modeBtn.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor };
  });
  assert.equal(hoverStyle.color, 'rgb(245, 245, 245)', 'Hovered mode button text must stay bright and readable');
  assert.notEqual(hoverStyle.color, hoverStyle.bg, 'Hovered mode button text must not match its background');

  // Clicking ? on the spine opens shortcuts directly inside the right inspector
  await page.locator('.arasaka-spine-util-btn[aria-label="Toggle keyboard shortcuts"]').click();
  await page.waitForFunction(() => document.querySelector('#inspector-sidebar')?.getAttribute('data-tab') === 'shortcuts');
  // Clicking again returns to scope
  await page.locator('.arasaka-spine-util-btn[aria-label="Toggle keyboard shortcuts"]').click();
  await page.waitForFunction(() => document.querySelector('#inspector-sidebar')?.getAttribute('data-tab') === 'scope');

  // Switching back to obsidian-amber cleanly removes every Arasaka structural element
  await input.fill('/theme amber');
  await input.press('Enter');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'obsidian-amber');
  assert.equal(await page.locator('.arasaka-spine').count(), 0);
  assert.equal(await page.locator('.arasaka-horizon').count(), 0);
  assert.equal(await page.locator('.arasaka-gemini-backdrop').count(), 0);
  assert.equal(await page.locator('.arasaka-braille-logo').count(), 0);
  assert.equal((await page.locator('.dock-caret-glyph').innerText()).trim(), '❯');
});

test('ARASAKA tool call lights blink crimson and flash silver on completion (never yellow or green)', async (t) => {
  const page = await openRenderer(t, { viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);
  const input = page.getByRole('textbox', { name: 'Prompt input' });

  await input.fill('/theme arasaka');
  await input.press('Enter');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'arasaka');

  await input.fill('Check tool dot flash');
  await input.press('Enter');
  const req = await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId });
  await emit({
    type: 'session_update',
    params: {
      sessionId: 'A',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc-flash-1',
        title: 'Read README',
        kind: 'read',
        status: 'in_progress',
      },
    },
  });

  const glyph = page.locator('.tool-status-glyph').first();
  await glyph.waitFor({ state: 'visible' });
  const running = await glyph.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, animationName: cs.animationName };
  });
  assert.equal(running.color, 'rgb(220, 30, 50)', 'Running ARASAKA tool dot must be crimson');
  assert.equal(running.animationName, 'arasaka-tool-dot-blink', 'Running ARASAKA tool dot must use crimson blink');

  await emit({
    type: 'session_update',
    params: {
      sessionId: 'A',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc-flash-1',
        status: 'completed',
      },
    },
  });
  await page.waitForFunction(() => document.querySelector('.tool-status-glyph')?.classList.contains('tty-tool-flash'));
  const flash = await glyph.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, animationName: cs.animationName };
  });
  assert.equal(flash.animationName, 'arasaka-tool-flash', 'Completed ARASAKA tool dot must flash silver, not green');
});
