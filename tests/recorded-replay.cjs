// Opt-in offline replay of an explicitly recorded test answer. The fixture
// intercepts requests and supplies a local ACP socket. No model is contacted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { openRenderer } = require('./renderer-fixture.cjs');

async function main() {
  const record = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const duration = record.turnWallMs - record.timeToFirstAnswerMs;
  const count = record.answerChunks;
  assert.ok(count > 1 && duration > 0);
  let close;
  try {
    const page = await openRenderer({ after: fn => { close = fn; } }, { reducedMotion: 'no-preference' });
    await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
    const input = page.getByRole('textbox', { name: 'Prompt input' });
    await input.fill(record.prompt);
    await input.press('Enter');
    await page.waitForFunction(() => messages.some(m => m.type === 'prompt'));
    const button = page.getByRole('button', { name: 'Toggle sessions', exact: true });
    const box = await button.boundingBox();
    const coords = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const frameMs = await page.evaluate(async () => {
      await document.fonts.ready;
      const sample = () => new Promise(resolve => requestAnimationFrame(resolve));
      let last = await sample();
      const frames = [];
      for (let i = 0; i < 24; i++) {
        const now = await sample();
        frames.push(now - last);
        last = now;
      }
      return frames.sort((a,b) => a-b)[12];
    });
    await page.evaluate(({ answer, count, duration }) => {
      window.clickSamples = [];
      window.releaseSamples = [];
      window.clickFrameIntervals = [];
      const btn = document.querySelector('[aria-label="Toggle sessions"]');
      let releasedAt;
      btn.addEventListener('pointerup', event => { releasedAt = event.timeStamp; });
      btn.addEventListener('pointerdown', event => {
        requestAnimationFrame(first => requestAnimationFrame(next => window.clickFrameIntervals.push(+(next-first).toFixed(1))));
        const previous = btn.dataset.active;
        const observer = new MutationObserver(() => {
          if (btn.dataset.active === previous) return;
          observer.disconnect();
          requestAnimationFrame(() => setTimeout(() => {
            const painted = performance.now();
            window.clickSamples.push(+(painted - event.timeStamp).toFixed(1));
            window.releaseSamples.push(+(painted - releasedAt).toFixed(1));
          }, 0));
        });
        observer.observe(btn, { attributes: true, attributeFilter: ['data-active'] });
      });

      // The stored live run contains the output, count and overall duration,
      // not the original packet boundaries. Reconstruct evenly spaced chunks.
      const url = URL.createObjectURL(new Blob([`
        onmessage = ({data: {answer, count, duration}}) => {
          let i = 0, begin = 0;
          const send = () => {
            const end = Math.round(answer.length * ++i / count);
            postMessage({ text: answer.slice(begin, end), last: i === count });
            begin = end;
            if (i < count) setTimeout(send, duration / (count - 1));
          };
          send();
        };
      `], { type: 'text/javascript' }));
      const worker = new Worker(url);
      worker.onmessage = ({data}) => {
        window.emit({ type: 'session_update', params: { sessionId: 'A', update: {
          sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: data.text }
        }}});
        if (data.last) {
          window.emit({ type: 'turn_finished', sessionId: 'A', reqId: messages.find(m => m.type === 'prompt').reqId,
            result: {stopReason:'end_turn'} });
          worker.terminate();
          URL.revokeObjectURL(url);
          window.replayDone = true;
        }
      };
      worker.postMessage({ answer, count, duration });
    }, { answer: record.answer, count, duration });
    const start = performance.now();
    for (const fraction of [0.09, 0.26, 0.41, 0.59, 0.73, 0.91]) {
      const delay = start + duration * fraction - performance.now();
      await new Promise(resolve => setTimeout(resolve, Math.max(0, delay)));
      await page.mouse.click(coords.x, coords.y);
    }
    await page.waitForFunction(() => window.replayDone && document.querySelector('.app-shell')?.dataset.streaming === 'false'
      && !document.querySelector('.pending-history-text'), undefined, { timeout: duration + 10000 });
    const result = await page.evaluate(() => {
      const scroll = document.querySelector('.transcript-scroll');
      return { annotations: [...document.querySelectorAll('.assistant-markdown annotation')].map(a => a.textContent),
        userFormulas: document.querySelectorAll('.tui-user-text .katex').length, parseErrors: document.querySelectorAll('.katex-error').length,
        atLatest: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 3, clickMs: window.clickSamples, releaseMs: window.releaseSamples, clickFrameIntervals: window.clickFrameIntervals };
    });
    assert.deepEqual(result.annotations, record.assistantAnnotations);
    assert.equal(result.userFormulas,record.userFormulas);
    assert.equal(result.parseErrors,0);
    assert.ok(result.atLatest);
    assert.equal(result.clickMs.length,6);
    console.log(JSON.stringify({ frameMs: +frameMs.toFixed(2), answerSha256: record.answerSha256, chunks: count, durationMs: duration,
      userFormulas: result.userFormulas, assistantFormulas: result.annotations.length, atLatest: result.atLatest, clickMs: result.clickMs, releaseMs: result.releaseMs, clickFrameIntervals: result.clickFrameIntervals }));
  } finally { if (close) await close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
