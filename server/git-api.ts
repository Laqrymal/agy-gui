import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  GitBranchInfo,
  GitCommitInfo,
  GitDiffFile,
  GitStashEntry,
  GitStatusResponse,
  TurnGitDiff,
} from '../src/types/acp.js';
import { readWorkspaceFile, type WorkspaceFileScope } from './workspace-api.js';

const execFileAsync = promisify(execFile);

const MAX_DIFF_FILES = 40;
const MAX_DIFF_CHARS = 180_000;
const GIT_TIMEOUT_MS = 15_000;

function gitEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...extra,
  };
}

async function runGit(
  cwd: string,
  args: string[],
  opts: { env?: Record<string, string>; maxBuffer?: number; timeout?: number } = {}
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    cwd,
    env: gitEnv(opts.env),
    maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
    timeout: opts.timeout ?? GIT_TIMEOUT_MS,
  });
}

async function resolveRepoRoot(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(path.resolve(cwd), ['rev-parse', '--show-toplevel'], { timeout: 3000 });
    const root = stdout.trim();
    return root ? await fs.realpath(root).catch(() => root) : null;
  } catch {
    return null;
  }
}

function validateRelPath(repoRoot: string, rawPath: string): string {
  if (typeof rawPath !== 'string') throw new Error('Invalid file path');
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned || cleaned.startsWith('/') || cleaned.startsWith('-') || /[\x00-\x1f\x7f]/.test(cleaned)) {
    throw new Error(`Invalid repository path: ${rawPath}`);
  }
  const abs = path.resolve(repoRoot, cleaned);
  const rel = path.relative(repoRoot, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes repository root: ${rawPath}`);
  }
  return rel.split(path.sep).join('/');
}

function isValidSha(sha: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(sha.trim());
}

async function validateBranchName(repoRoot: string, rawName: string): Promise<string> {
  const name = rawName.trim();
  if (!name || name.startsWith('-') || /[\x00-\x1f\x7f\s~^:?*\[\\]/.test(name)) {
    throw new Error('Invalid branch name');
  }
  await runGit(repoRoot, ['check-ref-format', '--branch', name]);
  return name;
}

function countDiffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions++;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
  }
  return { additions, deletions };
}

function clipDiff(diff: string): string {
  if (diff.length <= MAX_DIFF_CHARS) return diff;
  return `${diff.slice(0, MAX_DIFF_CHARS)}\n\n… (diff truncated for display)`;
}

async function hasHeadCommit(repoRoot: string): Promise<boolean> {
  try {
    await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

async function readUntrackedDiff(repoRoot: string, relPath: string, scope: WorkspaceFileScope): Promise<string> {
  try {
    const { content } = await readWorkspaceFile(path.join(repoRoot, relPath), scope);
    if (content.includes('\0')) return `(binary untracked file: ${relPath})`;
    const previewLines = content.split('\n').slice(0, 200);
    const suffix = content.split('\n').length > 200 ? '\n… (preview truncated at 200 lines)' : '';
    return (
      `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${previewLines.length} @@\n` +
      previewLines.map((l) => `+${l}`).join('\n') +
      suffix
    );
  } catch {
    return `(binary or unreadable untracked file: ${relPath})`;
  }
}

export async function getGitStatus(
  cwd: string,
  scope: WorkspaceFileScope,
  includeUntracked = true
): Promise<GitStatusResponse> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) {
    return { isGitRepo: false, staged: [], unstaged: [] };
  }

  try {
    const [statusOut, headShaOut] = await Promise.all([
      runGit(repoRoot, [
        'status',
        '--porcelain=v1',
        '--branch',
        '-z',
        includeUntracked ? '-uall' : '-uno',
      ]),
      runGit(repoRoot, ['rev-parse', '--short', 'HEAD']).catch(() => ({ stdout: '' })),
    ]);

    const tokens = statusOut.stdout.split('\0').filter((t) => t.length > 0);
    let branch = 'HEAD';
    let detached = false;
    let upstream: string | undefined;
    let ahead = 0;
    let behind = 0;

    const stagedEntries: Array<{ path: string; status: string; oldPath?: string }> = [];
    const unstagedEntries: Array<{ path: string; status: string; oldPath?: string }> = [];

    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      if (entry.startsWith('## ')) {
        const header = entry.slice(3).trim();
        if (header.startsWith('No commits yet on ')) {
          branch = header.slice('No commits yet on '.length).trim();
        } else if (header.startsWith('HEAD (no branch)')) {
          branch = 'HEAD';
          detached = true;
        } else {
          const bracketMatch = /\[([^\]]+)\]$/.exec(header);
          const refPart = bracketMatch ? header.slice(0, bracketMatch.index).trim() : header;
          const [localBranch, up] = refPart.split('...');
          branch = localBranch || 'HEAD';
          if (up) upstream = up.trim();
          if (bracketMatch) {
            const aheadM = /ahead (\d+)/.exec(bracketMatch[1]);
            const behindM = /behind (\d+)/.exec(bracketMatch[1]);
            if (aheadM) ahead = Number(aheadM[1]);
            if (behindM) behind = Number(behindM[1]);
          }
        }
        continue;
      }

      const x = entry[0] || ' ';
      const y = entry[1] || ' ';
      const filePath = entry.slice(3);
      let oldPath: string | undefined;
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        oldPath = tokens[i + 1];
        i++;
      }

      if (x === '?' && y === '?') {
        if (includeUntracked) {
          unstagedEntries.push({ path: filePath, status: '??' });
        }
        continue;
      }

      if (x !== ' ' && x !== '?') {
        stagedEntries.push({ path: filePath, status: x, oldPath });
      }
      if (y !== ' ' && y !== '?') {
        unstagedEntries.push({ path: filePath, status: y, oldPath });
      }
    }

    const staged: GitDiffFile[] = [];
    for (const item of stagedEntries.slice(0, MAX_DIFF_FILES)) {
      const { stdout } = await runGit(repoRoot, ['diff', '--cached', '--', item.path]).catch(() => ({ stdout: '' }));
      const diff = clipDiff(stdout || '(no staged textual diff)');
      const { additions, deletions } = countDiffStats(diff);
      staged.push({
        path: item.path,
        oldPath: item.oldPath,
        status: item.status,
        additions,
        deletions,
        diff,
        staged: true,
      });
    }

    const unstaged: GitDiffFile[] = [];
    for (const item of unstagedEntries.slice(0, MAX_DIFF_FILES)) {
      let diff = '';
      if (item.status === '??') {
        diff = await readUntrackedDiff(repoRoot, item.path, scope);
      } else {
        const { stdout } = await runGit(repoRoot, ['diff', '--', item.path]).catch(() => ({ stdout: '' }));
        diff = clipDiff(stdout || '(no unstaged textual diff)');
      }
      const { additions, deletions } = countDiffStats(diff);
      unstaged.push({
        path: item.path,
        oldPath: item.oldPath,
        status: item.status,
        additions,
        deletions,
        diff,
        staged: false,
      });
    }

    return {
      isGitRepo: true,
      repoRoot,
      branch,
      detached,
      headSha: headShaOut.stdout.trim() || undefined,
      upstream,
      ahead,
      behind,
      staged,
      unstaged,
    };
  } catch (err) {
    return {
      isGitRepo: true,
      repoRoot,
      staged: [],
      unstaged: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function stageGitFiles(cwd: string, paths?: string[], all = false): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  if (all) {
    await runGit(repoRoot, ['add', '-A']);
    return;
  }
  const safePaths = (paths ?? []).map((p) => validateRelPath(repoRoot, p));
  if (safePaths.length === 0) throw new Error('No file paths specified');
  await runGit(repoRoot, ['add', '--', ...safePaths]);
}

export async function unstageGitFiles(cwd: string, paths?: string[], all = false): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const hasHead = await hasHeadCommit(repoRoot);
  if (all) {
    if (hasHead) {
      await runGit(repoRoot, ['reset', '-q', 'HEAD']);
    } else {
      await runGit(repoRoot, ['rm', '-r', '--cached', '--quiet', '.']).catch(() => {});
    }
    return;
  }
  const safePaths = (paths ?? []).map((p) => validateRelPath(repoRoot, p));
  if (safePaths.length === 0) throw new Error('No file paths specified');
  if (hasHead) {
    await runGit(repoRoot, ['reset', '-q', 'HEAD', '--', ...safePaths]);
  } else {
    await runGit(repoRoot, ['rm', '--cached', '--quiet', '--', ...safePaths]);
  }
}

export async function discardGitFile(cwd: string, relPath: string): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const safe = validateRelPath(repoRoot, relPath);

  // Check if file is tracked in the index
  let tracked = true;
  try {
    await runGit(repoRoot, ['ls-files', '--error-unmatch', '--', safe]);
  } catch {
    tracked = false;
  }

  if (tracked) {
    await runGit(repoRoot, ['checkout', '--', safe]);
  } else {
    const abs = path.resolve(repoRoot, safe);
    const stat = await fs.lstat(abs);
    if (stat.isDirectory()) {
      await fs.rm(abs, { recursive: true, force: true });
    } else {
      await fs.unlink(abs);
    }
  }
}

export async function commitGitChanges(
  cwd: string,
  message: string,
  opts: { stageAll?: boolean; amend?: boolean } = {}
): Promise<{ sha: string; subject: string }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const cleanMsg = message.trim();
  if (!cleanMsg) throw new Error('Commit message cannot be empty');

  if (opts.stageAll) {
    await runGit(repoRoot, ['add', '-A']);
  }

  const args = ['commit'];
  if (opts.amend) args.push('--amend');
  args.push('-m', cleanMsg);
  await runGit(repoRoot, args);

  const { stdout } = await runGit(repoRoot, ['log', '-1', '--format=%h%x1f%s']);
  const [sha = '', subject = cleanMsg.split('\n')[0]] = stdout.trim().split('\x1f');
  return { sha, subject };
}

export async function listGitBranches(cwd: string): Promise<{ isGitRepo: boolean; branches: GitBranchInfo[] }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) return { isGitRepo: false, branches: [] };

  const { stdout } = await runGit(repoRoot, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(HEAD)%09%(refname:short)%09%(upstream:short)%09%(upstream:track)%09%(contents:subject)',
    'refs/heads',
  ]).catch(() => ({ stdout: '' }));

  const branches: GitBranchInfo[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [headMark, name, upstream, track, subject] = line.split('\t');
    if (!name) continue;
    const aheadM = /ahead (\d+)/.exec(track || '');
    const behindM = /behind (\d+)/.exec(track || '');
    branches.push({
      name,
      current: headMark === '*',
      upstream: upstream || undefined,
      ahead: aheadM ? Number(aheadM[1]) : undefined,
      behind: behindM ? Number(behindM[1]) : undefined,
      subject: subject || undefined,
    });
  }
  return { isGitRepo: true, branches };
}

export async function checkoutGitBranch(cwd: string, branch: string): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const safeBranch = await validateBranchName(repoRoot, branch);
  await runGit(repoRoot, ['checkout', safeBranch]);
}

export async function createGitBranch(cwd: string, branch: string): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const safeBranch = await validateBranchName(repoRoot, branch);
  await runGit(repoRoot, ['checkout', '-b', safeBranch]);
}

export async function getGitLog(
  cwd: string,
  limit = 25
): Promise<{ isGitRepo: boolean; commits: GitCommitInfo[] }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) return { isGitRepo: false, commits: [] };
  const clamped = Math.max(1, Math.min(80, Math.floor(limit)));
  const { stdout } = await runGit(repoRoot, [
    'log',
    `-n`,
    String(clamped),
    '--format=%H%x1f%h%x1f%s%x1f%an%x1f%cr%x1f%D',
  ]).catch(() => ({ stdout: '' }));

  const commits: GitCommitInfo[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [sha, shortSha, subject, author, relativeDate, refs] = line.split('\x1f');
    if (!sha) continue;
    commits.push({
      sha,
      shortSha: shortSha || sha.slice(0, 7),
      subject: subject || '(no subject)',
      author: author || '',
      relativeDate: relativeDate || '',
      refs: refs?.trim() || undefined,
    });
  }
  return { isGitRepo: true, commits };
}

export async function getGitCommitDiff(
  cwd: string,
  sha: string
): Promise<{ sha: string; files: GitDiffFile[] }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  if (!isValidSha(sha)) throw new Error('Invalid commit hash');

  const { stdout: statOut } = await runGit(repoRoot, [
    'show',
    '--format=',
    '--name-status',
    '-M',
    sha,
  ]);
  const entries = statOut
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_DIFF_FILES);

  const files: GitDiffFile[] = [];
  for (const line of entries) {
    const cols = line.split('\t');
    const rawStatus = cols[0] || 'M';
    const status = rawStatus[0] || 'M';
    const filePath = cols.length >= 3 ? cols[2] : cols[1];
    if (!filePath) continue;
    const { stdout: patchOut } = await runGit(repoRoot, [
      'show',
      '--format=',
      '--patch',
      '-M',
      sha,
      '--',
      filePath,
    ]).catch(() => ({ stdout: '' }));
    const diff = clipDiff(patchOut || '(binary or empty patch)');
    const { additions, deletions } = countDiffStats(diff);
    files.push({ path: filePath, status, additions, deletions, diff });
  }
  return { sha, files };
}

export async function listGitStashes(cwd: string): Promise<{ isGitRepo: boolean; stashes: GitStashEntry[] }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) return { isGitRepo: false, stashes: [] };
  const { stdout } = await runGit(repoRoot, ['stash', 'list', '--format=%gd%x1f%gs%x1f%cr']).catch(() => ({
    stdout: '',
  }));
  const stashes: GitStashEntry[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [ref, message, relativeDate] = line.split('\x1f');
    const idxMatch = /stash@\{(\d+)\}/.exec(ref || '');
    if (!idxMatch) continue;
    stashes.push({
      ref,
      index: Number(idxMatch[1]),
      message: message || ref,
      relativeDate: relativeDate || '',
    });
  }
  return { isGitRepo: true, stashes };
}

export async function pushGitStash(cwd: string, message?: string, includeUntracked = true): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  const args = ['stash', 'push'];
  if (includeUntracked) args.push('-u');
  const clean = message?.trim();
  if (clean) args.push('-m', clean);
  await runGit(repoRoot, args);
}

export async function applyGitStash(cwd: string, index: number, pop = false): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  if (!Number.isInteger(index) || index < 0 || index > 500) throw new Error('Invalid stash index');
  await runGit(repoRoot, ['stash', pop ? 'pop' : 'apply', `stash@{${index}}`]);
}

export async function dropGitStash(cwd: string, index: number): Promise<void> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  if (!Number.isInteger(index) || index < 0 || index > 500) throw new Error('Invalid stash index');
  await runGit(repoRoot, ['stash', 'drop', `stash@{${index}}`]);
}

/* ==========================================================================
   Per-Prompt Working-Tree Snapshot Engine (Zero Repo Pollution)
   Uses an ephemeral GIT_INDEX_FILE in os.tmpdir() + git write-tree so we never
   mutate the user's real .git/index, HEAD, or git stash!
   ========================================================================== */

export interface WorktreeSnapshot {
  repoRoot: string;
  treeSha: string;
  branch?: string;
}

export async function captureWorktreeSnapshot(
  cwd: string,
  includeUntracked = true
): Promise<WorktreeSnapshot | null> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) return null;

  const tmpIndex = path.join(os.tmpdir(), `agy-git-idx-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: tmpIndex };
  try {
    // Seed temporary index from HEAD (or empty index for unborn repos)
    if (await hasHeadCommit(repoRoot)) {
      await runGit(repoRoot, ['read-tree', 'HEAD'], { env, timeout: 5000 });
    }
    // Stage either all files (including untracked) or only tracked modifications
    await runGit(repoRoot, ['add', includeUntracked ? '-A' : '-u'], { env, timeout: 8000 });
    const [{ stdout: treeOut }, { stdout: branchOut }] = await Promise.all([
      runGit(repoRoot, ['write-tree'], { env, timeout: 5000 }),
      runGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 2000 }).catch(() => ({ stdout: 'HEAD' })),
    ]);
    const treeSha = treeOut.trim();
    if (!isValidSha(treeSha)) return null;
    return {
      repoRoot,
      treeSha,
      branch: branchOut.trim() || undefined,
    };
  } catch {
    return null;
  } finally {
    await fs.unlink(tmpIndex).catch(() => {});
  }
}

export async function diffWorktreeSnapshots(
  before: WorktreeSnapshot,
  after: WorktreeSnapshot
): Promise<TurnGitDiff | null> {
  if (before.repoRoot !== after.repoRoot || before.treeSha === after.treeSha) {
    return null;
  }
  const repoRoot = after.repoRoot;
  const { stdout: statusOut } = await runGit(repoRoot, [
    'diff',
    '--name-status',
    '-M',
    before.treeSha,
    after.treeSha,
  ]);
  const lines = statusOut
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  const files: GitDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const line of lines.slice(0, MAX_DIFF_FILES)) {
    const cols = line.split('\t');
    const rawStatus = cols[0] || 'M';
    const status = rawStatus[0] || 'M';
    const oldPath = cols.length >= 3 ? cols[1] : undefined;
    const filePath = cols.length >= 3 ? cols[2] : cols[1];
    if (!filePath) continue;

    const diffArgs = ['diff', '-M', before.treeSha, after.treeSha, '--', filePath];
    if (oldPath) diffArgs.push(oldPath);
    const { stdout: patchOut } = await runGit(repoRoot, diffArgs).catch(() => ({ stdout: '' }));
    const diff = clipDiff(patchOut || '(binary or empty diff)');
    const { additions, deletions } = countDiffStats(diff);
    totalAdditions += additions;
    totalDeletions += deletions;
    files.push({ path: filePath, oldPath, status, additions, deletions, diff });
  }

  return {
    source: 'git',
    branch: after.branch || before.branch,
    beforeTree: before.treeSha,
    afterTree: after.treeSha,
    capturedAt: Date.now(),
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function restoreWorktreeSnapshot(
  cwd: string,
  beforeTree: string,
  afterTree?: string,
  paths?: string[]
): Promise<{ restored: number; removed: number }> {
  const repoRoot = await resolveRepoRoot(cwd);
  if (!repoRoot) throw new Error('Not a git repository');
  if (!isValidSha(beforeTree)) throw new Error('Invalid snapshot hash');

  let targetPaths: string[];
  if (paths && paths.length > 0) {
    targetPaths = paths.map((p) => validateRelPath(repoRoot, p));
  } else if (afterTree && isValidSha(afterTree)) {
    const { stdout } = await runGit(repoRoot, ['diff', '--name-only', beforeTree, afterTree]);
    targetPaths = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((p) => validateRelPath(repoRoot, p));
  } else {
    throw new Error('Specify files or afterTree to restore');
  }

  let restored = 0;
  let removed = 0;
  const hasHead = await hasHeadCommit(repoRoot);

  for (const rel of targetPaths) {
    // Check if the file existed in beforeTree
    let existedBefore = false;
    try {
      await runGit(repoRoot, ['cat-file', '-e', `${beforeTree}:${rel}`]);
      existedBefore = true;
    } catch {
      existedBefore = false;
    }

    if (existedBefore) {
      await runGit(repoRoot, ['checkout', beforeTree, '--', rel]);
      if (hasHead) {
        await runGit(repoRoot, ['reset', '-q', 'HEAD', '--', rel]).catch(() => {});
      }
      restored++;
    } else {
      // File was newly created during the prompt — remove it cleanly from worktree & index
      await runGit(repoRoot, ['rm', '-f', '--cached', '--ignore-unmatch', '--', rel]).catch(() => {});
      const abs = path.resolve(repoRoot, rel);
      await fs.rm(abs, { recursive: true, force: true }).catch(() => {});
      removed++;
    }
  }

  return { restored, removed };
}
