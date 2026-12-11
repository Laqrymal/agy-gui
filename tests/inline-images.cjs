const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { openRenderer, expandWorkspace } = require('./renderer-fixture.cjs');

// An SVG fixture with known dimensions makes the image layout check deterministic.
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="orange"/></svg>';
const block = { type: 'image', mimeType: 'image/svg+xml', data: Buffer.from(svg).toString('base64') };

test('images render in place in replies, tool results and restored prompts', async t => {
  const appDir = process.env.AGY_RENDERER_DIR ? path.dirname(path.resolve(process.env.AGY_RENDERER_DIR)) : process.cwd();
  const { startAgyServer } = await import(path.join(appDir, 'dist-server/server/index.js'));
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-chat-image-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await fs.mkdir(path.join(cwd, 'figures'));
  await fs.writeFile(path.join(cwd, 'figures/My Plot#1.svg'), svg);
  const other = path.join(cwd, 'other.svg');
  await fs.writeFile(other, svg);
  const server = await startAgyServer({ port: 0, defaultCwd: cwd, authToken: 'fixture' });
  t.after(() => server.stop());
  const requests = [];
  const page = await openRenderer(t, { prepare: async p => {
    await p.addInitScript((ws) => {
      localStorage.setItem('agy.workspaces', JSON.stringify([ws]));
    }, cwd);
    await p.route('**/api/workspace/image?**', route => {
      const url = new URL(route.request().url());
      const query = url.searchParams;
      requests.push([query.get('cwd'), query.get('path')]);
      return route.fetch({ url: server.url + url.pathname + url.search, headers: { Cookie: 'agy_session=fixture' } })
        .then(response => route.fulfill({ response }));
    });
    await p.route('**/api/workspace/files?**', route => {
      return route.fulfill({ json: { files: [{ path: other, relativePath: 'other.svg', name: 'other.svg',
        ext: '.svg', size: svg.length }] } });
    });
  } });
  await page.waitForFunction(() => messages.some(m => m.type === 'session_new'));
  await page.evaluate(({image, cwd, other}) => {
    emit({ type: 'session_list', sessions: [{ sessionId: 'B', cwd, title: 'Conversation B' }] });
    window.replay = { B: [
      { sessionUpdate: 'user_message_chunk', content: image },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '![Density](<figures/My%20Plot%231.svg>)' } },
      { sessionUpdate: 'agent_message_chunk', content: image },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Also [saved plot](file://' + other + ').' } },
      { sessionUpdate: 'tool_call', toolCallId: 'image-tool', name: 'plot', status: 'completed',
        content: [{ type: 'content', content: image }, { type: 'text', text: 'Plot diagnostics' }] },
    ] };
  }, { image: block, cwd, other });
  await expandWorkspace(page, cwd);
  await page.locator('.session-item').filter({ hasText: 'Conversation B' }).click();
  const promptImage = page.locator('.tui-user-turn img');
  await promptImage.waitFor({ timeout: 2000 });
  await promptImage.scrollIntoViewIfNeeded();
  await promptImage.evaluate(img => img.decode());
  assert.ok(await promptImage.evaluate(img => img.naturalWidth === 1200 && img.clientWidth > 100 && img.clientWidth <= 720 &&
    Math.abs(img.clientWidth / img.clientHeight - 2) < 0.05));
  const density = page.getByRole('img', { name: 'Density', exact: true });
  await density.click();
  const viewer = page.getByRole('dialog');
  const shown = () => viewer.locator('img').getAttribute('alt');
  assert.equal(await shown(), 'Density');
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await page.keyboard.press('ArrowRight');
  assert.equal(await shown(), 'Image'); // embedded assistant image
  assert.match(await viewer.getByRole('button', { name: 'Fit image' }).innerText(), /100%/);
  await page.keyboard.press('ArrowRight');
  assert.equal(await shown(), 'other.svg'); // local file-link preview
  await page.keyboard.press('ArrowRight');
  assert.equal(await shown(), 'Image'); // same image bytes, distinct tool result
  await page.keyboard.press('ArrowRight');
  assert.equal(await shown(), 'Image');
  for (const name of ['other.svg', 'Image', 'Density', 'Image', 'Image']) {
    await page.keyboard.press('ArrowLeft');
    assert.equal(await shown(), name);
  }
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'saved plot' }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.transcript-scroll img')].filter(img =>
    img.complete && img.naturalWidth === 1200).length === 5);
  assert.ok(requests.every(([requestCwd]) => requestCwd === cwd));
  assert.deepEqual([...new Set(requests.map(([, target]) => target))].sort(), [other, 'figures/My Plot#1.svg'].sort());
  assert.equal(await page.locator('.tui-tool .tool-header-row').getAttribute('aria-expanded'), 'false');
  await page.locator('.tui-tool img').waitFor();
  assert.equal(await page.locator('.tui-tool img').evaluate(img => img.naturalWidth), 1200);
  assert.equal(await page.evaluate(() => messages.filter(m => m.type === 'prompt').length), 0);
  const input = page.getByRole('textbox', { name: 'Prompt input' });
  await input.fill('@other');
  await page.getByRole('option', { name: /@other\.svg/ }).click();
  await page.locator('.attachment-chip img').waitFor();
  await input.evaluate((el, svg) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([svg], 'pasted.svg', { type: 'image/svg+xml' }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }));
  }, svg);
  await page.getByRole('img', { name: 'pasted.svg' }).waitFor();
  await input.press('Enter');
  await page.locator('.tui-user-turn').last().getByRole('img', { name: 'other.svg' }).waitFor();
  await page.locator('.tui-user-turn').last().getByRole('img', { name: 'pasted.svg' }).waitFor();
  assert.deepEqual(await page.evaluate(() => messages.findLast(m => m.type === 'prompt').prompt
    .filter(part => part.type === 'image').map(part => part.data)), [block.data, block.data]);
  await page.evaluate(() => emit({ type: 'session_update', params: { sessionId: 'B', update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '![Missing figure](missing.png)' },
  } } }));
  await page.locator('.assistant-markdown').filter({ has: page.locator('.stream-cursor') }).last().scrollIntoViewIfNeeded();
  await page.getByText('Missing figure · Preview unavailable', { exact: true }).waitFor();
});
