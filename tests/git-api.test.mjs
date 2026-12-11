import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { after, test } from 'node:test';
import {
  captureWorktreeSnapshot,
  checkoutGitBranch,
  commitGitChanges,
  createGitBranch,
  diffWorktreeSnapshots,
  discardGitFile,
  getGitCommitDiff,
  getGitStatus,
  isValidSha,
  pushGitStash,
  restoreWorktreeSnapshot,
  stageGitFiles,
  unstageGitFiles,
  validateRelPath,
} from '../server/git-api.ts';
import { getGitDiff, WorkspaceAccessError, WorkspaceFileScope } from '../server/workspace-api.ts';

const execFileAsync = promisify(execFile);

const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-git-api-test-'));
after(async () => {
  await fs.rm(fixtureRoot, { recursive: true, force: true });
});

async function git(cwd, ...args) {
  return execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

async function initRepo(name) {
  const dir = path.join(fixtureRoot, name);
  await fs.mkdir(dir, { recursive: true });
  await git(dir, 'init', '-b', 'main');
  await fs.writeFile(path.join(dir, 'README.md'), 'hello\n');
  await git(dir, 'add', 'README.md');
  await git(dir, 'commit', '-m', 'initial');
  return dir;
}

test('validateRelPath blocks .git (case-insensitively on macOS), allows ..env, and isValidSha rejects whitespace', () => {
  const root = path.join(fixtureRoot, 'validate-root');
  assert.equal(validateRelPath(root, '..env'), '..env');
  assert.equal(validateRelPath(root, 'sub/..env'), 'sub/..env');
  assert.throws(() => validateRelPath(root, '..'), /escapes/i);
  assert.throws(() => validateRelPath(root, '../outside.txt'), /escapes/i);
  assert.throws(() => validateRelPath(root, '.git'), /\.git/i);
  assert.throws(() => validateRelPath(root, '.git/config'), /\.git/i);
  assert.throws(() => validateRelPath(root, 'nested/.git/HEAD'), /\.git/i);
  if (process.platform === 'darwin' || process.platform === 'win32') {
    assert.throws(() => validateRelPath(root, '.GIT'), /\.git/i);
    assert.throws(() => validateRelPath(root, '.Git/HEAD'), /\.git/i);
  }

  assert.equal(isValidSha('abcdef1'), true);
  assert.equal(isValidSha('0123456789abcdef0123456789abcdef01234567'), true);
  assert.equal(isValidSha(' abcdef1'), false);
  assert.equal(isValidSha('abcdef1 '), false);
  assert.equal(isValidSha('abcdef1\n'), false);
  assert.equal(isValidSha('short'), false);
});

test('P0: discardGitFile and restoreWorktreeSnapshot block .git wipe and symlink escape deletion', async () => {
  const repo = await initRepo('p0-security');
  const outsideDir = path.join(fixtureRoot, 'outside-secret');
  await fs.mkdir(outsideDir, { recursive: true });
  const outsideFile = path.join(outsideDir, 'keep-me.txt');
  await fs.writeFile(outsideFile, 'precious data');

  // Create in-repo symlink directory pointing outside the repo
  await fs.symlink(outsideDir, path.join(repo, 'escape-link'));

  const scope = new WorkspaceFileScope(repo);

  // Attempt to delete external file via symlink traversal in discardGitFile
  await assert.rejects(() => discardGitFile(repo, 'escape-link/keep-me.txt', scope), /symlink|escape|outside/i);
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'precious data');

  // Attempt to wipe .git via discardGitFile
  await assert.rejects(() => discardGitFile(repo, '.git', scope), /\.git/i);
  await assert.rejects(() => discardGitFile(repo, '.git/HEAD', scope), /\.git/i);
  if (process.platform === 'darwin') {
    await assert.rejects(() => discardGitFile(repo, '.GIT', scope), /\.git/i);
  }
  assert.ok((await fs.stat(path.join(repo, '.git', 'HEAD'))).isFile());

  // Attempt the same attacks via restoreWorktreeSnapshot
  const snap = await captureWorktreeSnapshot(repo, true, scope);
  assert.ok(snap);
  await assert.rejects(
    () => restoreWorktreeSnapshot(repo, snap.treeSha, undefined, ['escape-link/keep-me.txt'], scope),
    /symlink|escape|outside/i
  );
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'precious data');

  await assert.rejects(
    () => restoreWorktreeSnapshot(repo, snap.treeSha, undefined, ['.git'], scope),
    /\.git/i
  );
  assert.ok((await fs.stat(path.join(repo, '.git', 'HEAD'))).isFile());

  // Discarding the untracked symlink itself removes ONLY the symlink, leaving outsideDir intact
  await discardGitFile(repo, 'escape-link', scope);
  await assert.rejects(fs.lstat(path.join(repo, 'escape-link')));
  assert.equal(await fs.readFile(outsideFile, 'utf8'), 'precious data');
});

test('discardGitFile discards newly staged (A ) files and ..env files; restoreWorktreeSnapshot preserves pre-existing staged changes', async () => {
  const repo = await initRepo('stage-restore');
  const scope = new WorkspaceFileScope(repo);

  // Newly staged file (A ) is completely discarded from index and worktree
  await fs.writeFile(path.join(repo, 'brand-new.txt'), 'staged new\n');
  await fs.writeFile(path.join(repo, '..env'), 'SECRET=1\n');
  await stageGitFiles(repo, ['brand-new.txt', '..env'], false, scope);

  await discardGitFile(repo, 'brand-new.txt', scope);
  await assert.rejects(fs.stat(path.join(repo, 'brand-new.txt')));
  const statusAfterNewDiscard = await getGitStatus(repo, scope);
  assert.equal(statusAfterNewDiscard.staged.some((f) => f.path === 'brand-new.txt'), false);

  await discardGitFile(repo, '..env', scope);
  await assert.rejects(fs.stat(path.join(repo, '..env')));

  // Pre-existing staged change on README.md must survive restoreWorktreeSnapshot
  await fs.writeFile(path.join(repo, 'README.md'), 'staged-v1\n');
  await stageGitFiles(repo, ['README.md'], false, scope);

  // Capture snapshot before turn (worktree has staged-v1, index has staged-v1)
  const before = await captureWorktreeSnapshot(repo, true, scope);
  assert.ok(before);

  // Turn modifies README.md in worktree AND creates a new untracked file
  await fs.writeFile(path.join(repo, 'README.md'), 'turn-v2\n');
  await fs.writeFile(path.join(repo, 'turn-created.txt'), 'temp\n');
  const after = await captureWorktreeSnapshot(repo, true, scope);
  assert.ok(after);

  const restored = await restoreWorktreeSnapshot(repo, before.treeSha, after.treeSha, undefined, scope);
  assert.equal(restored.restored, 1);
  assert.equal(restored.removed, 1);
  assert.equal(await fs.readFile(path.join(repo, 'README.md'), 'utf8'), 'staged-v1\n');
  await assert.rejects(fs.stat(path.join(repo, 'turn-created.txt')));

  // Verify the pre-existing staged change in .git/index was NOT wiped!
  const { stdout: stagedDiff } = await git(repo, 'diff', '--cached', '--', 'README.md');
  assert.match(stagedDiff, /\+staged-v1/);
});

test('non-ASCII (CJK/accented) filenames and renames work across status, commit diff, turn snapshot diff/restore, and legacy getGitDiff', async () => {
  const repo = await initRepo('unicode-repo');
  const scope = new WorkspaceFileScope(repo);

  const cjkName = '中文文档.txt';
  const renamedName = 'café-改名.txt';
  await fs.writeFile(path.join(repo, cjkName), '第一行\n');

  // Status & legacy getGitDiff on untracked CJK file
  const status1 = await getGitStatus(repo, scope, true);
  assert.ok(status1.unstaged.some((f) => f.path === cjkName));
  const legacy1 = await getGitDiff(repo, scope);
  assert.ok(legacy1.files.some((f) => f.path === cjkName && f.diff.includes('+第一行')));

  // Commit the CJK file and verify getGitCommitDiff returns unquoted path & patch
  await commitGitChanges(repo, 'add unicode file', { stageAll: true }, scope);
  const { stdout: shaOut } = await git(repo, 'rev-parse', 'HEAD');
  const commitDiff = await getGitCommitDiff(repo, shaOut.trim(), scope);
  assert.equal(commitDiff.files.length, 1);
  assert.equal(commitDiff.files[0].path, cjkName);
  assert.match(commitDiff.files[0].diff, /\+第一行/);

  // Turn snapshot across rename + edit of non-ASCII file
  const before = await captureWorktreeSnapshot(repo, true, scope);
  assert.ok(before);
  await fs.rename(path.join(repo, cjkName), path.join(repo, renamedName));
  await fs.writeFile(path.join(repo, renamedName), '第一行\n第二行\n');
  const after = await captureWorktreeSnapshot(repo, true, scope);
  assert.ok(after);

  const turnDiff = await diffWorktreeSnapshots(before, after);
  assert.ok(turnDiff);
  assert.ok(turnDiff.files.some((f) => f.path === renamedName && f.diff.includes('+第二行')));

  // Legacy getGitDiff on staged rename
  await stageGitFiles(repo, [cjkName, renamedName], false, scope);
  const legacyRename = await getGitDiff(repo, scope);
  assert.ok(legacyRename.files.some((f) => f.path === renamedName && f.diff.includes('+第二行')));

  // Restore snapshot cleanly restores original CJK file and removes renamed file
  await unstageGitFiles(repo, undefined, true, scope);
  await restoreWorktreeSnapshot(repo, before.treeSha, after.treeSha, undefined, scope);
  assert.equal(await fs.readFile(path.join(repo, cjkName), 'utf8'), '第一行\n');
  await assert.rejects(fs.stat(path.join(repo, renamedName)));
});

test('parent-repo escape is blocked when workspace is a subfolder of an unapproved parent git repo', async () => {
  const parentRepo = await initRepo('monorepo');
  const subDir = path.join(parentRepo, 'packages', 'web');
  const siblingDir = path.join(parentRepo, 'packages', 'secret');
  await fs.mkdir(subDir, { recursive: true });
  await fs.mkdir(siblingDir, { recursive: true });
  await fs.writeFile(path.join(subDir, 'app.ts'), 'export const x = 1;\n');
  await fs.writeFile(path.join(siblingDir, 'keys.txt'), 'TOP_SECRET\n');
  await git(parentRepo, 'add', '-A');
  await git(parentRepo, 'commit', '-m', 'add packages');

  // Modify files in BOTH approved subfolder and unapproved sibling/root
  await fs.writeFile(path.join(subDir, 'app.ts'), 'export const x = 2;\n');
  await fs.writeFile(path.join(siblingDir, 'keys.txt'), 'MODIFIED_SECRET\n');
  await fs.writeFile(path.join(parentRepo, 'root-untracked.txt'), 'outside\n');

  // Scope approves ONLY packages/web, NOT parentRepo!
  const scope = new WorkspaceFileScope(subDir);

  // getGitStatus only sees packages/web files
  const status = await getGitStatus(subDir, scope, true);
  assert.equal(status.isGitRepo, true);
  assert.deepEqual(status.unstaged.map((f) => f.path), ['packages/web/app.ts']);

  // Legacy getGitDiff only sees packages/web files
  const legacy = await getGitDiff(subDir, scope);
  assert.deepEqual(legacy.files.map((f) => f.path), ['packages/web/app.ts']);

  // Commit diff only exposes packages/web files
  const { stdout: headSha } = await git(parentRepo, 'rev-parse', 'HEAD');
  const commitDiff = await getGitCommitDiff(subDir, headSha.trim(), scope);
  assert.deepEqual(commitDiff.files.map((f) => f.path), ['packages/web/app.ts']);

  // Path-targeted mutations outside packages/web are rejected with WorkspaceAccessError
  await assert.rejects(() => stageGitFiles(subDir, ['packages/secret/keys.txt'], false, scope), WorkspaceAccessError);
  await assert.rejects(() => discardGitFile(subDir, 'packages/secret/keys.txt', scope), WorkspaceAccessError);
  await assert.rejects(() => discardGitFile(subDir, 'root-untracked.txt', scope), WorkspaceAccessError);
  assert.equal(await fs.readFile(path.join(parentRepo, 'root-untracked.txt'), 'utf8'), 'outside\n');

  // stage all inside subDir only stages packages/web, NOT sibling/root
  await stageGitFiles(subDir, undefined, true, scope);
  const { stdout: cachedNames } = await git(parentRepo, 'diff', '--cached', '--name-only');
  assert.deepEqual(cachedNames.trim().split('\n'), ['packages/web/app.ts']);
  await unstageGitFiles(subDir, undefined, true, scope);

  // Repo-wide mutating operations are rejected when parent repo is outside scope
  await assert.rejects(() => commitGitChanges(subDir, 'nope', {}, scope), WorkspaceAccessError);
  await assert.rejects(() => createGitBranch(subDir, 'sneaky', scope), WorkspaceAccessError);
  await assert.rejects(() => checkoutGitBranch(subDir, 'main', scope), WorkspaceAccessError);
  await assert.rejects(() => pushGitStash(subDir, 'sneaky', true, scope), WorkspaceAccessError);
});
