const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openRenderer } = require('./renderer-fixture.cjs');

test('unfocused window pauses ambient animations and timers while keeping active turn spinner alive', async (t) => {
  const page = await openRenderer(t, { reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.messages.some((m) => m.type === 'session_new'));
  const emit = (packet) => page.evaluate((event) => window.emit(event), packet);

  // Confirm initial focused state
  assert.equal(await page.locator('.app-shell').getAttribute('data-window-focused'), 'true');

  // Switch to Arasaka briefly or verify ambient portrait + CRT + welcome/sculpture in Amber
  const readFrames = () =>
    page.evaluate(() => ({
      welcome: document.querySelector('.tui-welcome-box .welcome-stage-pre, .tui-welcome-box pre:not(.ascii-logo-block)')?.textContent ?? '',
      sculpture: document.querySelector('.sculpture-pre')?.textContent ?? '',
      geminiPlay: getComputedStyle(document.querySelector('.gemini-print')).animationPlayState,
      eyePlay: getComputedStyle(document.querySelector('.gemini-eye-open')).animationPlayState,
    }));

  // Trigger blur while mocking document.hasFocus() = false (as macOS does when another app is active)
  await page.evaluate(() => {
    window.__origHasFocus = document.hasFocus.bind(document);
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
  await page.waitForFunction(() => document.querySelector('.app-shell')?.getAttribute('data-window-focused') === 'false');

  const pausedStart = await readFrames();
  assert.equal(pausedStart.geminiPlay, 'paused', 'Gemini breathing should pause when unfocused');
  assert.equal(pausedStart.eyePlay, 'paused', 'Gemini blinking should pause when unfocused');

  await page.waitForTimeout(450);
  const pausedEnd = await readFrames();
  assert.equal(pausedEnd.welcome, pausedStart.welcome, 'Welcome stage should freeze when unfocused');
  assert.equal(pausedEnd.sculpture, pausedStart.sculpture, 'Physics sculpture should freeze when unfocused');

  // Active streaming turn spinner must remain live even when AGY sits unfocused side-by-side
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('Background streaming check');
  await input.press('Enter');
  const req = await page.waitForFunction(() => window.messages.find((m) => m.type === 'prompt'));
  const { reqId } = await req.jsonValue();
  await emit({ type: 'turn_started', sessionId: 'A', reqId });

  const spinner = page.locator('.tui-activity-row .tty-blossom-spinner');
  await spinner.waitFor({ state: 'visible' });
  const spinnerFrames = new Set();
  for (let i = 0; i < 6 && spinnerFrames.size < 2; i++) {
    spinnerFrames.add(await spinner.getAttribute('data-frame'));
    await page.waitForTimeout(260);
  }
  assert.ok(spinnerFrames.size >= 2, `Expected active spinner to keep moving while unfocused, saw: ${[...spinnerFrames].join(',')}`);

  // Restore focus and confirm ambient animations resume
  await page.evaluate(() => {
    document.hasFocus = window.__origHasFocus;
    window.dispatchEvent(new Event('focus'));
  });
  await page.waitForFunction(() => document.querySelector('.app-shell')?.getAttribute('data-window-focused') === 'true');
  const resumed = await page.evaluate(() => ({
    geminiPlay: getComputedStyle(document.querySelector('.gemini-print')).animationPlayState,
    eyePlay: getComputedStyle(document.querySelector('.gemini-eye-open')).animationPlayState,
  }));
  assert.equal(resumed.geminiPlay, 'running', 'Gemini breathing should resume when focused');
  assert.equal(resumed.eyePlay, 'running', 'Gemini blinking should resume when focused');
});
