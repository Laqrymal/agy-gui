/* Opt-in renderer benchmark. Compare two builds with the same AGY_RENDERER_DIR,
 * CHROME_PATH, window size, and motion settings. No backend or personal chats. */
const { openRenderer } = require('./renderer-fixture.cjs');
const assert = require('node:assert/strict');

function section(i) {
  return 'For mode ' + i + ' the response at $\\omega_{' + i + '}$ follows from the integral.\n\n' +
    '$$\n\\chi_{' + i + '}(q,i\\Omega_m)=\\frac{1}{\\beta}\\sum_{n=-\\infty}^{\\infty}' +
    '\\int \\frac{d^2 k}{(2\\pi)^2}\\,G_n(k)G_{n+m}(k+q).\n$$';
}
const historyLength = Number(process.env.AGY_BENCH_TURNS || 120);
const perReply = 5, streamSections = Number(process.env.AGY_BENCH_SECTIONS || 160);
const phase = process.argv[2] || 'stream';

(async () => {
  let close;
  try {
    const page = await openRenderer({ after(fn) { close = fn; } }, { reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
    await page.evaluate(() => {
      window.frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      // The next rAF after an observed frame includes at least one rendering opportunity.
      window.painted = async () => { await frame(); await frame(); };
      window.latest = () => [...document.querySelectorAll('.assistant-markdown')].at(-1);
      window.tailParagraph = msg => {
        let last = msg?.lastElementChild;
        if (last?.classList.contains('stream-cursor')) last = last.previousElementSibling;
        return last?.classList.contains('markdown-slice') ? last.lastElementChild : last;
      };
      window.hasFinalPlate = end => {
        const prev = end?.previousElementSibling || (end?.parentElement?.classList.contains('markdown-slice') ? end.parentElement.previousElementSibling : null);
        const plate = prev?.matches('.katex-display') ? prev : [...(prev?.querySelectorAll('.katex-display') || [])].at(-1);
        if (!plate?.querySelector('.katex-html')) return false;
        const r = plate.getBoundingClientRect(), port = document.querySelector('.transcript-scroll').getBoundingClientRect();
        return r.bottom > port.top && r.top < port.bottom;
      };
      window.until = async (ready) => {
        const limit = performance.now() + 120_000;
        while (!ready()) {
          if (performance.now() > limit) throw Error('Expected visible UI was not produced');
          await frame();
        }
      };
      window.agsend = text => emit({ type: 'session_update', params: {
        sessionId: 'A', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
      }});
    });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const cpu = async () => {
      const {metrics} = await cdp.send('Performance.getMetrics');
      return metrics.find(m => m.name === 'TaskDuration').value * 1000;
    };
    const results = { phase, browser: (await cdp.send('Browser.getVersion')).product, deviceScale: await page.evaluate(() => devicePixelRatio), historyLength, perReply, streamSections };
    if (phase === 'history') {
      const rows = Array.from({ length: historyLength }, (_, i) => [
        { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Derive response ' + i } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text',
          text: Array.from({ length: perReply }, (_, j) => section(i * perReply + j)).join('\n\n') + '\n\nEnd of reply ' + i + '.' } }
      ]).flat();
      await page.evaluate(rows => { window.replay = { B: rows }; }, rows);
      for (const key of ['openMs', 'reopenMs']) {
        results[key] = await page.evaluate(async last => {
          const t = performance.now();
          window.historyStart = t;
          [...document.querySelectorAll('.session-item')].find(el => el.textContent.includes('Conversation B'))?.querySelector('.session-item-main')?.click();
          await until(() => {
            const msg = latest(), end = tailParagraph(msg);
            if (!end?.textContent.endsWith('End of reply ' + last + '.')) return false;
            // Require a typeset final answer, visible in the actual scrollport, not a skeleton.
            const rect = end.getBoundingClientRect(), port = document.querySelector('.transcript-scroll').getBoundingClientRect();
            return hasFinalPlate(end) && rect.bottom <= port.bottom + 1 && rect.bottom >= port.top;
          });
          await painted();
          return +(performance.now() - t).toFixed(1);
        }, historyLength - 1);
        const fullyReady = await page.evaluate(async expected => {
          await until(() => !document.querySelector('.pending-history-text'));
          if (document.querySelectorAll('.assistant-markdown .katex').length !== expected)
            throw Error('Not all historical formulas rendered');
          return +(performance.now() - window.historyStart).toFixed(1);
        }, historyLength * perReply * 2);
        if (key === 'openMs') results.allHistoryReadyMs = fullyReady;
        if (key === 'openMs') {
          await page.locator('.session-item').filter({ hasText: 'Conversation A' }).click();
          await page.waitForFunction(() => !document.querySelector('.assistant-markdown'));
        }
      }
      results.scroll = await page.evaluate(async () => {
        const scroll = document.querySelector('.transcript-scroll'), top = scroll.scrollTop;
        const intervals = [];
        let last = await frame();
        for (let i = 1; i <= 45; i++) {
          scroll.scrollTop = top - i * 160;
          const now = await frame();
          intervals.push(now - last); last = now;
        }
        const sorted = intervals.sort((a,b) => a-b);
        return { p50ms: sorted[22], p95ms: sorted[42], worstMs: sorted.at(-1) };
      });
    } else if (phase === 'stream' || phase === 'input') {
      const input = page.getByRole('textbox', { name: 'Prompt input' });
      await input.fill('Derive the response.');
      await input.press('Enter');
      const initial = Array.from({ length: streamSections }, (_, i) => section(i)).join('\n\n') + '\n\nEnd of derivation.';
      results.firstRenderMs = await page.evaluate(async text => {
        const t = performance.now();
        agsend(text);
        await until(() => tailParagraph(latest())?.textContent === 'End of derivation.' &&
          hasFinalPlate(tailParagraph(latest())));
        await painted();
        return +(performance.now() - t).toFixed(1);
      }, initial);
      // Do not mistake early viewport readiness for completion of all typesetting.
      await page.waitForFunction(n => document.querySelectorAll('.assistant-markdown .katex').length === n &&
        !document.querySelector('.pending-history-text'), streamSections * 2);
      if (phase === 'input') {
        const btn = page.locator('button.sidebar-fold-btn[data-side="left"]');
        const box = await btn.boundingBox();
        const coords = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        results.pointerToPaintMs = [];
        results.updateTaskMs = [];
        for (let i = 0; i < 11; i++) {
          // Measure renderer main-thread work for an ordinary append, with no
          // sidebar resize, protocol evaluation loop or fixed sleeps in the interval.
          const prior = await cpu();
          await page.evaluate(async i => {
            const suffix = ' Sample ' + i + '.';
            await new Promise(resolve => {
              const target = latest(), obs = new MutationObserver(() => {
                if (!tailParagraph(target)?.textContent.endsWith(suffix)) return;
                obs.disconnect(); requestAnimationFrame(() => setTimeout(resolve, 0));
              });
              obs.observe(target,{subtree:true, childList:true, characterData:true});
              agsend(suffix);
            });
          }, i);
          results.updateTaskMs.push(+((await cpu()) - prior).toFixed(2));
          // Trusted Chromium input queued alongside a fresh model chunk.
          await page.evaluate(i => {
            const button = document.querySelector('button.sidebar-fold-btn[data-side="left"]'), before = button.dataset.state;
            window.clickResult = new Promise(resolve => {
              button.addEventListener('pointerdown', event => {
                const obs = new MutationObserver(() => {
                  if (button.dataset.state === before) return;
                  obs.disconnect();
                  requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - event.timeStamp), 0));
                });
                obs.observe(button,{attributes:true,attributeFilter:['data-state']});
              },{once:true});
            });
            setTimeout(() => agsend(' Click ' + i + '.'), 0);
          },i);
          await cdp.send('Input.dispatchMouseEvent',{...coords,type:'mousePressed',button:'left',clickCount:1});
          await cdp.send('Input.dispatchMouseEvent',{...coords,type:'mouseReleased',button:'left',clickCount:1});
          results.pointerToPaintMs.push(+(await page.evaluate(()=>window.clickResult)).toFixed(1));
        }
      } else {
      results.chunkPaintMs = [];
      results.clickDuringChunkMs = [];
      for (let i = 0; i < 9; i++) {
        const values = await page.evaluate(async i => {
          const suffix = ' Step ' + i + '.', start = performance.now();
          // A click queued on the UI thread just after the model delivers a token.
          let clicked;
          const button = document.querySelector('button.sidebar-fold-btn[data-side="left"]');
          const before = button.dataset.state;
          const clickPaint = new Promise(resolve => setTimeout(async () => {
            button.click();
            await until(() => button.dataset.state !== before);
            await painted();
            clicked = performance.now(); resolve();
          }, 1));
          agsend(suffix);
          await until(() => tailParagraph(latest())?.textContent.endsWith(suffix));
          await painted();
          const paintedAt = performance.now();
          await clickPaint;
          return [paintedAt - start, clicked - start].map(v => +v.toFixed(1));
        }, i);
        results.chunkPaintMs.push(values[0]); results.clickDuringChunkMs.push(values[1]);
      }
      }
    } else { throw Error('Choose stream, input or history'); }
    results.domElements = await page.locator('*').count();
    results.formulasInDOM = await page.locator('.assistant-markdown .katex').count();
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(results));
  } finally { if (close) await close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
