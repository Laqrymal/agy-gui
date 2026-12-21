import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';

// Even the baseline implementation resolves its private configuration only in this fixture.
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-workspace-test-'));
const home = mock.method(os, 'homedir', () => fixture);
const api = await import('../server/workspace-api.ts');
const cliDir = path.join(fixture, '.gemini', 'antigravity-cli');
const cliFile = path.join(cliDir, 'settings.json');
const guiFile = path.join(cliDir, 'gui-settings.json');
await fs.mkdir(cliDir, { recursive: true });
after(async () => {
  home.mock.restore();
  await fs.rm(fixture, { recursive: true, force: true });
});

test('settings refuse malformed JSON and preserve the original bytes', async () => {
  await fs.writeFile(cliFile, '{not json');
  await assert.rejects(api.saveAgySettings({ verboseSteps: true }), /settings.json/);
  assert.equal(await fs.readFile(cliFile, 'utf8'), '{not json');
});

test('serialized patches preserve unrelated CLI and GUI fields; saved values match the CLI schema', async () => {
  await fs.writeFile(cliFile, JSON.stringify({ extra: 7, permissions: { ask: ['command(make)'] } }));
  await fs.writeFile(guiFile, JSON.stringify({ appearance: { fontMode: 'tui-mono' }, existing: true }));
  await Promise.all([
    api.saveAgySettings({ verboseSteps: false, appearance: { fontSize: 15, textColor: '#80C0F0', textOpacity: 60 } }),
    api.saveAgySettings({ queuedMessages: 'next-invocation', allowList: ['command(pwd)'] }),
    api.saveAgySettings({ appearance: { theme: 'chalkboard-light', interfaceOpacity: 65, backdropBlur: 40 } }),
  ]);
  const cli = JSON.parse(await fs.readFile(cliFile, 'utf8'));
  assert.deepEqual(cli, {
    extra: 7, permissions: { ask: ['command(make)'], allow: ['command(pwd)'] },
    verbosity: 'medium', queuedMessages: 'queue',
  });
  const gui = JSON.parse(await fs.readFile(guiFile, 'utf8'));
  assert.deepEqual(gui, { existing: true, appearance: {
    fontMode: 'tui-mono', fontSize: 15, theme: 'chalkboard-light', textColor: '#80c0f0', textOpacity: 60,
    interfaceOpacity: 65, backdropBlur: 40,
  } });
  const settings = await api.getAgySettings();
  assert.equal(settings.queuedMessages, 'next-invocation');
  assert.equal(settings.desktopSecurity.terminalSandbox, null);
  assert.deepEqual(settings.appearance, gui.appearance);
  await api.saveAgySettings({ appearance: { theme: 'cytus-os', textColor: 'red; opacity: 0', textOpacity: 101, interfaceOpacity: 0, backdropBlur: 101 } });
  assert.deepEqual((await api.getAgySettings()).appearance, gui.appearance);
  await api.saveAgySettings({ appearance: { theme: 'arasaka' } });
  assert.equal((await api.getAgySettings()).appearance?.theme, 'arasaka');
  await api.saveAgySettings({ appearance: { theme: 'chalkboard-light' } });
  await api.saveAgySettings({ appearance: { textColor: null, textOpacity: 100 } });
  assert.deepEqual((await api.getAgySettings()).appearance, { ...gui.appearance, textColor: null, textOpacity: 100 });
  assert.equal((await fs.stat(cliFile)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(guiFile)).mode & 0o777, 0o600);
  await assert.rejects(fs.access(path.join(fixture, '.gemini', 'config', 'config.json')), { code: 'ENOENT' });
});

test('editing a long deny list never silently discards existing rules', async () => {
  const rules = Array.from({ length: 205 }, (_, index) => 'command(fixture' + index + ')');
  await fs.writeFile(cliFile, JSON.stringify({ permissions: { deny: rules } }));
  await api.saveAgySettings({ verboseSteps: true });
  const previous = await fs.readFile(cliFile, 'utf8');
  assert.deepEqual(JSON.parse(previous).permissions.deny, rules);
  await assert.rejects(api.saveAgySettings({ denyList: [...rules, 'command(extra)'] }), /complete rule list/);
  assert.equal(await fs.readFile(cliFile, 'utf8'), previous);
});

test('last-opened chat IDs survive reopen, rapid selection and unrelated settings saves', async () => {
  await fs.writeFile(guiFile, JSON.stringify({ workspaces: ['/alpha', '/beta'] }));
  await Promise.all([
    api.rememberSession('/alpha', 'newer'),
    api.rememberSession('/beta', 'other'),
    api.rememberSession('/alpha', 'older-but-last-opened'),
    api.saveAgySettings({ notifications: false }),
  ]);
  assert.deepEqual(await api.readLastUsedSessions(), { '/alpha': 'older-but-last-opened', '/beta': 'other' });
  assert.deepEqual(JSON.parse(await fs.readFile(guiFile, 'utf8')).workspaces, ['/alpha', '/beta']);
});

test('custom session titles persist cleanly in gui-settings.json and clear when blank', async () => {
  await api.saveSessionTitle('sess-1', '  Quantum   Refactor  ');
  await api.saveSessionTitle('sess-2', 'Forked Scratchpad');
  assert.deepEqual(await api.readSessionTitles(), {
    'sess-1': 'Quantum Refactor',
    'sess-2': 'Forked Scratchpad',
  });
  await api.saveSessionTitle('sess-1', '   ');
  assert.deepEqual(await api.readSessionTitles(), {
    'sess-2': 'Forked Scratchpad',
  });
});

test('session deletion validates IDs and cleans up saved titles and last-used pointers', async () => {
  await fs.writeFile(guiFile, JSON.stringify({}));
  assert.equal(api.isValidSessionId('51c72278-12ea-4efc-b91b-3ef30e865c78'), true);
  assert.equal(api.isValidSessionId('--older-than'), false);
  assert.equal(api.isValidSessionId('../escape'), false);
  assert.equal(api.isValidSessionId(''), false);

  await api.saveSessionTitle('del-1', 'To Delete');
  await api.saveSessionTitle('keep-1', 'Keep Me');
  await api.rememberSession('/alpha', 'del-1');
  await api.rememberSession('/beta', 'keep-1');
  await api.saveAgySettings({ sessionOrder: ['del-1', 'keep-1'] });
  assert.deepEqual((await api.getAgySettings()).sessionOrder, ['del-1', 'keep-1']);

  await api.cleanupDeletedSessionMetadata('del-1');
  assert.deepEqual(await api.readSessionTitles(), { 'keep-1': 'Keep Me' });
  assert.deepEqual(await api.readLastUsedSessions(), { '/beta': 'keep-1' });
  assert.deepEqual((await api.getAgySettings()).sessionOrder, ['keep-1']);
});

test('standalone workspace directories are isolated per chat, safely cleaned up, and empty leftovers pruned', async () => {
  const standaloneRoot = path.join(fixture, 'standalone-root');
  const dirA = await api.createStandaloneWorkspaceDir(standaloneRoot);
  const dirB = await api.createStandaloneWorkspaceDir(standaloneRoot);
  assert.notEqual(dirA, dirB);
  assert.equal(api.isStandaloneCwd(dirA, standaloneRoot), true);
  assert.equal(api.isStandaloneCwd(dirB, standaloneRoot), true);
  assert.equal(api.isStandaloneCwd(standaloneRoot, standaloneRoot), false);
  assert.equal(api.isStandaloneCwd(fixture, standaloneRoot), false);
  assert.equal(api.isStandaloneCwd(path.join(standaloneRoot, '..', 'escape'), standaloneRoot), false);

  // Files written inside dirA stay isolated from dirB
  await fs.writeFile(path.join(dirA, 'notes.txt'), 'secret A');
  assert.deepEqual(await fs.readdir(dirB), []);

  // Pruning empty dirs removes only unreferenced empty dirs, never non-empty or kept dirs
  const dirEmptyAbandoned = await api.createStandaloneWorkspaceDir(standaloneRoot);
  const pruned = await api.pruneEmptyStandaloneDirs([dirB], standaloneRoot, 0);
  assert.equal(pruned, 1);
  await assert.rejects(fs.stat(dirEmptyAbandoned));
  assert.equal((await fs.stat(dirA)).isDirectory(), true);
  assert.equal((await fs.stat(dirB)).isDirectory(), true);

  // Cleanup removes target standalone folder with contents, refuses root or external paths
  assert.equal(await api.cleanupStandaloneWorkspaceDir(standaloneRoot, standaloneRoot), false);
  assert.equal(await api.cleanupStandaloneWorkspaceDir(fixture, standaloneRoot), false);
  assert.equal(await api.cleanupStandaloneWorkspaceDir(dirA, standaloneRoot), true);
  await assert.rejects(fs.stat(dirA));
  assert.equal((await fs.stat(dirB)).isDirectory(), true);

  // ..-prefixed folder names inside standaloneRoot are valid standalone dirs
  assert.equal(api.isStandaloneCwd(path.join(standaloneRoot, '..env'), standaloneRoot), true);
  assert.equal(api.isStandaloneCwd(path.join(standaloneRoot, '..'), standaloneRoot), false);
});

test('default standalone chats inside ~/.gemini are accessible while all other ~/.gemini and ~/.ssh paths stay blocked', async () => {
  const defaultStandaloneDir = await api.createStandaloneWorkspaceDir();
  assert.equal(api.isStandaloneCwd(defaultStandaloneDir), true);
  const chatFile = path.join(defaultStandaloneDir, 'scratch.txt');
  await fs.writeFile(chatFile, 'standalone ok');

  const scope = new api.WorkspaceFileScope(path.join(fixture, 'other-root'));
  await scope.approve(defaultStandaloneDir);
  assert.equal((await api.readWorkspaceFile(chatFile, scope)).content, 'standalone ok');

  // Symlink inside standalone chat pointing to ~/.gemini/antigravity-cli/settings.json is blocked
  await fs.writeFile(cliFile, JSON.stringify({ secret: true }));
  await fs.symlink(cliFile, path.join(defaultStandaloneDir, 'leak.json'));
  await assert.rejects(
    api.readWorkspaceFile(path.join(defaultStandaloneDir, 'leak.json'), scope),
    api.WorkspaceAccessError
  );

  // Approving standaloneRoot itself, ~/.gemini, ~/.ssh, or / is rejected
  await assert.rejects(scope.approve(api.getStandaloneRoot()), api.WorkspaceAccessError);
  await assert.rejects(scope.approve(path.join(fixture, '.gemini')), api.WorkspaceAccessError);
  await assert.rejects(scope.approve('/'), api.WorkspaceAccessError);

  await api.cleanupStandaloneWorkspaceDir(defaultStandaloneDir);
});

test('WorkspaceFileScope still resolves defaultCwd when gui-settings.json is corrupt, and saveAgySettings validates workspaces, projectNotes, and 500-item sessionOrder', async () => {
  const defaultRoot = path.join(fixture, 'corrupt-test-root');
  await fs.mkdir(defaultRoot, { recursive: true });
  const okFile = path.join(defaultRoot, 'ok.txt');
  await fs.writeFile(okFile, 'still works');

  // Corrupt gui-settings.json must not break defaultCwd access
  await fs.writeFile(guiFile, '{corrupt json');
  const scope = new api.WorkspaceFileScope(defaultRoot);
  assert.equal((await api.readWorkspaceFile(okFile, scope)).content, 'still works');

  // Restore valid JSON for settings validation checks
  await fs.writeFile(guiFile, JSON.stringify({}));
  await fs.writeFile(cliFile, JSON.stringify({}));

  await assert.rejects(api.saveAgySettings({ workspaces: ['/'] }), api.WorkspaceAccessError);
  await assert.rejects(api.saveAgySettings({ workspaces: [path.join(fixture, '.ssh')] }), api.WorkspaceAccessError);
  await assert.rejects(api.saveAgySettings({ workspaces: [path.join(fixture, '.gemini')] }), api.WorkspaceAccessError);

  // projectNotes validates shape and merges with existing entries
  await assert.rejects(api.saveAgySettings({ projectNotes: ['bad'] }), /projectNotes/);
  await assert.rejects(
    api.saveAgySettings({ projectNotes: { '/proj-a': { preferredWidth: 'invalid' } } }),
    /preferredWidth/
  );
  await api.saveAgySettings({ projectNotes: { '/proj-a': { preferredWidth: 'wide' } } });
  await api.saveAgySettings({ projectNotes: { '/proj-b': { preferredWidth: 'compact' } } });
  assert.deepEqual((await api.getAgySettings()).projectNotes, {
    '/proj-a': { preferredWidth: 'wide' },
    '/proj-b': { preferredWidth: 'compact' },
  });

  // sessionOrder preserves up to 500 entries instead of truncating at 200
  const longOrder = Array.from({ length: 350 }, (_, i) => `sess-${i}`);
  const saved = await api.saveAgySettings({ sessionOrder: longOrder });
  assert.equal(saved.sessionOrder?.length, 350);
});

test('workspace reads use selected and saved roots, deny protected targets and bound file contents', async () => {
  const root = path.join(fixture, 'project');
  const saved = path.join(fixture, 'saved');
  await fs.mkdir(root);
  await fs.mkdir(saved);
  await fs.writeFile(guiFile, JSON.stringify({ workspaces: [saved] }));
  const scope = new api.WorkspaceFileScope(root);
  const large = path.join(saved, 'large.txt');
  await fs.writeFile(large, 'A'.repeat(190_000));
  const preview = await api.readWorkspaceFile(large, scope);
  assert.equal(preview.content.length, 180_000);
  assert.equal(preview.size, 190_000);
  assert.equal(preview.truncated, true);
  await assert.rejects(api.readWorkspaceFile(saved, scope));
  const external = path.join(fixture, 'outside.txt');
  await fs.writeFile(external, 'fixture');
  await fs.symlink(external, path.join(root, 'linked.txt'));
  await assert.rejects(api.readWorkspaceFile(path.join(root, 'linked.txt'), scope), api.WorkspaceAccessError);
  await scope.approve(fixture);
  assert.equal((await api.readWorkspaceFile(external, scope)).content, 'fixture');
  await assert.rejects(api.readWorkspaceFile(cliFile, scope), api.WorkspaceAccessError);
  const sshTarget = path.join(fixture, 'moved-ssh');
  await fs.mkdir(sshTarget);
  await fs.symlink(sshTarget, path.join(fixture, '.ssh'));
  const protectedFile = path.join(sshTarget, 'fixture.txt');
  await fs.writeFile(protectedFile, 'fixture');
  await assert.rejects(api.readWorkspaceFile(protectedFile, scope), api.WorkspaceAccessError);
});

test('overlapping usage reads share one invocation until the short result cache expires', async (t) => {
  let count = 0;
  let time = 100;
  t.mock.method(Date, 'now', () => time);
  const read = api.createUsageReader(async () => {
    count++;
    return { ok: true, groups: [], fetchedAt: new Date().toISOString() };
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(count, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(await read(), first);
  assert.equal(count, 1);
  time += 3_001;
  await read();
  assert.equal(count, 2);
});

test('usage reader supports stale-while-revalidate, preserves last good snapshot on error, and notifies listeners', async (t) => {
  let count = 0;
  let time = 1_000;
  let releaseSecond;
  const updates = [];
  const refreshingStates = [];
  t.mock.method(Date, 'now', () => time);

  const read = api.createUsageReader(
    async () => {
      count++;
      if (count === 1) {
        return {
          ok: true,
          groups: [{ name: 'Gemini Models', buckets: [{ id: 'g5h', name: '5h', window: '5h', remaining_fraction: 0.9, reset_time: '' }] }],
          fetchedAt: new Date(time).toISOString(),
        };
      }
      if (count === 2) {
        await new Promise((resolve) => { releaseSecond = resolve; });
        return {
          ok: true,
          groups: [{ name: 'Gemini Models', buckets: [{ id: 'g5h', name: '5h', window: '5h', remaining_fraction: 0.85, reset_time: '' }] }],
          fetchedAt: new Date(time).toISOString(),
        };
      }
      return { ok: false, groups: [], fetchedAt: new Date(time).toISOString(), error: 'transient failure' };
    },
    {
      defaultFreshMs: 10_000,
      onUpdate: (quota) => updates.push(quota.groups[0]?.buckets[0]?.remaining_fraction),
      onRefreshingChange: (active) => refreshingStates.push(active),
    },
  );

  // Initial cold fetch populates cache + peek()
  const first = await read({ staleWhileRevalidate: true });
  assert.equal(first.ok, true);
  assert.equal(first.stale, undefined);
  assert.equal(read.peek()?.groups[0].buckets[0].remaining_fraction, 0.9);
  assert.deepEqual(updates, [0.9]);

  // After TTL expires, SWR returns cached snapshot immediately while refreshing in background
  time += 12_000;
  const swr = await read({ staleWhileRevalidate: true });
  assert.equal(swr.ok, true);
  assert.equal(swr.stale, true);
  assert.equal(swr.refreshing, true);
  assert.equal(swr.groups[0].buckets[0].remaining_fraction, 0.9);
  assert.equal(read.isRefreshing(), true);

  // When background fetch completes, peek() and onUpdate reflect the fresh value
  releaseSecond();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(read.isRefreshing(), false);
  assert.equal(read.peek()?.groups[0].buckets[0].remaining_fraction, 0.85);
  assert.deepEqual(updates, [0.9, 0.85]);

  // A subsequent failed refresh must not clobber last-known-good peek() or poison staleWhileRevalidate
  time += 12_000;
  const forcedErr = await read({ force: true });
  assert.equal(forcedErr.ok, false);
  assert.equal(read.peek()?.groups[0].buckets[0].remaining_fraction, 0.85);
  assert.deepEqual(updates, [0.9, 0.85]);
  const swrAfterErr = await read({ staleWhileRevalidate: true });
  assert.equal(swrAfterErr.ok, true);
  assert.equal(swrAfterErr.stale, true);
  assert.equal(swrAfterErr.groups[0].buckets[0].remaining_fraction, 0.85);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(refreshingStates[0], true);
  assert.equal(refreshingStates[refreshingStates.length - 1], false);

  // Synchronous throw inside fetchUsage must never leave isRefreshing() stuck true
  const syncStates = [];
  const throwingRead = api.createUsageReader(
    () => { throw new Error('closed sync'); },
    { onRefreshingChange: (active) => syncStates.push(active) }
  );
  await assert.rejects(() => throwingRead(), /closed sync/);
  assert.equal(throwingRead.isRefreshing(), false);
  assert.deepEqual(syncStates, [true, false]);
});

test('the desktop image endpoint returns scoped image bytes with the launch credential', async t => {
  const { startAgyServer } = await import('../server/index.ts');
  const root = path.join(fixture, 'figures');
  await fs.mkdir(root);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0x8AAAAASUVORK5CYII=', 'base64');
  await fs.writeFile(path.join(root, 'plot #1.png'), png);
  await fs.writeFile(path.join(root, 'notes.png'), 'ordinary text');
  const server = await startAgyServer({ port: 0, defaultCwd: root, authToken: 'image-test' });
  t.after(() => server.stop());
  const image = (target, authenticated = true) => fetch(server.url + '/api/workspace/image?' +
    new URLSearchParams({ path: target, cwd: root }), { headers: authenticated ? { Cookie: 'agy_session=image-test' } : {} });
  assert.equal((await image('plot #1.png', false)).status, 401);
  const res = await image('plot #1.png');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
  assert.equal((await image(cliFile)).status, 403);
  assert.equal((await image('notes.png')).status, 415);
  assert.equal((await image('missing.png')).status, 404);
  await fs.truncate(path.join(root, 'plot #1.png'), 32 * 1024 * 1024 + 1);
  assert.equal((await image('plot #1.png')).status, 413);
});
