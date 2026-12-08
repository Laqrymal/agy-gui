const {test} = require('node:test');
const assert = require('node:assert/strict');
const {openRenderer} = require('./renderer-fixture.cjs');

test('the scan beam moves inside the ASCII observatory without a window-wide sweep', async t => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  const shell = page.locator(".app-shell[data-fx='full'][data-crt='on']");
  await shell.waitFor();
  assert.equal(await shell.locator('.fx-refresh-band, .fx-scan-line').count(), 0);
  const sculpture = page.locator('.observatory-open');
  const beam = sculpture.locator('.cytus-scanline');
  await beam.waitFor({ state: 'visible' });
  const start = await beam.evaluate(el => el.style.top);
  await page.waitForFunction(top => document.querySelector('.observatory-open .cytus-scanline')?.style.top !== top, start);
  const name = await sculpture.getAttribute('aria-label');
  assert.equal(await sculpture.locator('.sculpture-row').count(), 17);
  await sculpture.locator('button').click();
  await page.waitForFunction(previous => document.querySelector('.observatory-open').getAttribute('aria-label') !== previous, name);
});

test('moving the pointer across empty transcript space leaves its pixels unchanged', async t => {
  const page = await openRenderer(t);
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  const transcript = page.locator('.transcript-scroll');
  await transcript.waitFor({ state: 'visible' });
  const port = await transcript.boundingBox();
  const x = Math.floor(port.x + port.width * .6);
  const y = Math.floor(port.y + port.height - 75);
  const clip = { x: x - 64, y: y - 32, width: 128, height: 64 };
  const sample = async pointerX => {
    await page.mouse.move(pointerX, y);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return page.screenshot({ clip, animations: 'disabled' });
  };
  const away = await sample(Math.floor(port.x + 20));
  const over = await sample(x);
  assert.ok(over.equals(away), 'the background should not light up under the pointer');
});

test('Gemini fits the rail and winks when petted or when a turn finishes', async t => {
  const page = await openRenderer(t);
  const portrait = page.getByRole('button', { name: 'Pet Gemini' });
  const print = portrait.locator('.gemini-print');
  await portrait.waitFor();
  const rail = await portrait.boundingBox();
  const art = await print.boundingBox();
  assert.ok(art.width > 150 && art.height > 150);
  assert.ok(art.width <= rail.width && art.height <= rail.height);
  assert.equal(await portrait.locator('.gemini-lid').first().evaluate(el => getComputedStyle(el).animationName), 'none');

  // The drawing must pick up theme changes without remounting the inspector.
  const inks = await page.evaluate(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    const samples = ['obsidian-amber', 'chalkboard-light'].map(theme => {
      root.dataset.theme = theme;
      const ink = selector => getComputedStyle(document.querySelector(selector)).color;
      return [ink('.gemini-ink-line'), ink('.sculpture-pre')];
    });
    root.dataset.theme = previous;
    return samples;
  });
  assert.notEqual(inks[0][0], inks[1][0]);
  for (const [portraitInk, sculptureInk] of inks) assert.equal(portraitInk, sculptureInk);

  const resting = await print.screenshot();
  await portrait.click();
  assert.equal(await portrait.getAttribute('data-happy'), 'true');
  assert.equal(await portrait.locator('.gemini-wink').evaluate(el => getComputedStyle(el).opacity), '1');
  assert.equal(await portrait.locator('.gemini-eye-near .gemini-eye-open').evaluate(el => getComputedStyle(el).opacity), '0');
  assert.ok(!resting.equals(await print.screenshot()));
  await page.locator(".gemini-portrait-btn[data-happy='false']").waitFor();

  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Offline portrait fixture');
  await input.press('Enter');
  await page.locator(".gemini-portrait-btn[data-streaming='true']").waitFor();
  await page.evaluate(() => {
    const request = messages.findLast(m => m.type === 'prompt');
    emit({ type: 'turn_finished', sessionId: 'A', reqId: request.reqId, result: { stopReason: 'end_turn' } });
  });
  await page.locator(".gemini-portrait-btn[data-streaming='false'][data-happy='true']").waitFor();
});

test('Gemini’s idle pose moves subtly without moving the sidebar and stops for Reduce Motion', async t => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  const print = page.locator('.gemini-print');
  await print.waitFor();
  const motion = await print.evaluate(el => {
    const breath = el.getAnimations()[0];
    if (!breath) return null;
    const button = el.closest('button');
    const sample = progress => {
      breath.currentTime = progress * breath.effect.getComputedTiming().duration;
      return { figure: el.getBoundingClientRect().toJSON(), button: button.getBoundingClientRect().toJSON() };
    };
    breath.pause();
    return [sample(0), sample(.45)];
  });
  assert.ok(motion, 'the portrait itself should move, not just its eyelids');
  const [rest, inhale] = motion;
  const lift = rest.figure.top - inhale.figure.top;
  assert.ok(lift > 0.5 && lift < 5, `expected a small lift, got ${lift}px`);
  assert.deepEqual(inhale.button, rest.button);

  const levels = await print.evaluate(el => {
    const shell = el.closest('.app-shell');
    const previous = shell.dataset.fx;
    const samples = ['full', 'calm', 'off'].map(level => {
      shell.dataset.fx = level;
      return [el, el.querySelector('.gemini-curl')].map(part => getComputedStyle(part).animationName !== 'none');
    });
    shell.dataset.fx = previous;
    return samples;
  });
  assert.deepEqual(levels, [[true, true], [true, false], [false, false]]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await print.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
});
