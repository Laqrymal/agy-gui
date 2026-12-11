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
import {
  isProtectedPath,
  readWorkspaceFile,
  WorkspaceAccessError,
  type WorkspaceFileScope,
} from './workspace-api.js';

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
  return execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    env: gitEnv(opts.env),
    maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
    timeout: opts.timeout ?? GIT_TIMEOUT_MS,
  });
}

function comparablePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'darwin' ? resolved.normalize('NFC').toLowerCase() : resolved;
}

function isPathWithin(root: string, target: string): boolean {
  const rel = path.relative(comparablePath(root), comparablePath(target));
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function containsGitDirSegment(relPosix: string): boolean {
  return relPosix.split('/').some((seg) => {
    const normalized =
      process.platform === 'darwin' || process.platform === 'win32'
        ? seg.normalize('NFC').toLowerCase()
        : seg;
    return normalized === '.git';
  });
}

async function resolveRealAncestor(target: string): Promise<string> {
  const abs = path.resolve(target);
  try {
    return await fs.realpath(abs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const parent = path.dirname(abs);
  if (parent === abs) throw new Error('Cannot resolve filesystem root');
  return path.join(await resolveRealAncestor(parent), path.basename(abs));
}

async function assertSafeFilesystemTarget(allowedRoot: string, absTarget: string): Promise<void> {
  const canonicalRoot = await fs.realpath(allowedRoot);
  const parentReal = await resolveRealAncestor(path.dirname(absTarget));
  if (!isPathWithin(canonicalRoot, parentReal)) {
    throw new Error(`Path traverses symbolic link outside allowed root: ${absTarget}`);
  }
  const relParent = path.relative(canonicalRoot, parentReal);
  if (relParent && containsGitDirSegment(relParent.split(path.sep).join('/'))) {
    throw new Error('Access to .git metadata is prohibited');
  }
  const finalTarget = path.join(parentReal, path.basename(absTarget));
  const relFinal = path.relative(canonicalRoot, finalTarget);
  if (!relFinal || relFinal === '..' || relFinal.startsWith('..' + path.sep) || path.isAbsolute(relFinal)) {
    throw new Error(`Path escapes allowed root: ${absTarget}`);
  }
  if (containsGitDirSegment(relFinal.split(path.sep).join('/'))) {
    throw new Error('Access to .git metadata is prohibited');
  }
  if (await isProtectedPath(finalTarget)) {
    throw new WorkspaceAccessError();
  }
}

interface ScopedRepo {
  repoRoot: string;
  workspaceRoot: string;
  allowedRoot: string;
  pathspecPrefix: string;
  parentRepoAllowed: boolean;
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

async function resolveScopedRepo(cwd: string, scope?: WorkspaceFileScope): Promise<ScopedRepo | null> {
  const workspaceRoot = await fs.realpath(path.resolve(cwd)).catch(() => path.resolve(cwd));
  const repoRoot = await resolveRepoRoot(workspaceRoot);
  if (!repoRoot) return null;

  if (!scope) {
    return {
      repoRoot,
      workspaceRoot,
      allowedRoot: repoRoot,
      pathspecPrefix: '',
      parentRepoAllowed: true,
    };
  }

  let parentRepoAllowed = false;
  try {
    await scope.resolve(repoRoot);
    parentRepoAllowed = true;
  } catch {
    parentRepoAllowed = false;
  }

  if (parentRepoAllowed) {
    return {
      repoRoot,
      workspaceRoot,
      allowedRoot: repoRoot,
      pathspecPrefix: '',
      parentRepoAllowed: true,
    };
  }

  const relPrefix = path.relative(repoRoot, workspaceRoot);
  if (!relPrefix || relPrefix === '..' || relPrefix.startsWith('..' + path.sep) || path.isAbsolute(relPrefix)) {
    throw new WorkspaceAccessError();
  }

  return {
    repoRoot,
    workspaceRoot,
    allowedRoot: workspaceRoot,
    pathspecPrefix: relPrefix.split(path.sep).join('/'),
    parentRepoAllowed: false,
  };
}

function requireFullRepoAccess(repo: ScopedRepo): void {
  if (!repo.parentRepoAllowed) {
    throw new WorkspaceAccessError();
  }
}

export function validateRelPath(repoRoot: string, rawPath: string, allowedRoot = repoRoot): string {
  if (typeof rawPath !== 'string') throw new Error('Invalid file path');
  const cleaned = rawPath.replace(/\\/g, '/');
  if (
    !cleaned ||
    !cleaned.trim() ||
    cleaned.startsWith('/') ||
    cleaned.startsWith('-') ||
    /[\x00-\x1f\x7f]/.test(cleaned)
  ) {
    throw new Error(`Invalid repository path: ${rawPath}`);
  }
  const abs = path.resolve(repoRoot, cleaned);
  const rel = path.relative(repoRoot, abs);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error(`Path escapes repository root: ${rawPath}`);
  }
  const relPosix = rel.split(path.sep).join('/');
  if (containsGitDirSegment(relPosix)) {
    throw new Error(`Access to .git metadata is prohibited: ${rawPath}`);
  }
  if (!isPathWithin(allowedRoot, abs)) {
    throw new WorkspaceAccessError();
  }
  return relPosix;
}

export function isValidSha(sha: string): boolean {
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha);
}

async function catFileExists(repoRoot: string, spec: string): Promise<boolean> {
  try {
    await runGit(repoRoot, ['cat-file', '-e', spec]);
    return true;
  } catch {
    return false;
  }
}

function parseNameStatusZ(
  stdout: string,
  trimLeadingNewlines = false
): Array<{ status: string; path: string; oldPath?: string }> {
  const tokens = stdout.split('\0');
  const entries: Array<{ status: string; path: string; oldPath?: string }> = [];
  let i = 0;
  while (i < tokens.length) {
    let rawStatus = tokens[i++];
    if (trimLeadingNewlines && rawStatus) {
      rawStatus = rawStatus.replace(/^\r?\n+/, '');
    }
    if (!rawStatus) continue;
    const status = rawStatus[0] || 'M';
    if (status === 'R' || status === 'C') {
      const oldPath = tokens[i++];
      const filePath = tokens[i++];
      if (filePath) entries.push({ status, path: filePath, oldPath });
    } else {
      const filePath = tokens[i++];
      if (filePath) entries.push({ status, path: filePath });
    }
  }
  return entries;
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
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) {
    return { isGitRepo: false, staged: [], unstaged: [] };
  }
  const { repoRoot, allowedRoot, pathspecPrefix } = repo;
  const scopeArgs = pathspecPrefix ? ['--', pathspecPrefix] : [];

  try {
    const [statusOut, headShaOut] = await Promise.all([
      runGit(repoRoot, [
        'status',
        '--porcelain=v1',
        '--branch',
        '-z',
        includeUntracked ? '-uall' : '-uno',
        ...scopeArgs,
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

      if (!filePath || !isPathWithin(allowedRoot, path.resolve(repoRoot, filePath))) {
        continue;
      }
      const safeOldPath =
        oldPath && isPathWithin(allowedRoot, path.resolve(repoRoot, oldPath)) ? oldPath : undefined;

      if (x === '?' && y === '?') {
        if (includeUntracked) {
          unstagedEntries.push({ path: filePath, status: '??' });
        }
        continue;
      }

      if (x !== ' ' && x !== '?') {
        stagedEntries.push({ path: filePath, status: x, oldPath: safeOldPath });
      }
      if (y !== ' ' && y !== '?') {
        unstagedEntries.push({ path: filePath, status: y, oldPath: safeOldPath });
      }
    }

    const staged: GitDiffFile[] = [];
    for (const item of stagedEntries.slice(0, MAX_DIFF_FILES)) {
      const diffArgs = ['diff', '--cached', '-M', '--', item.path];
      if (item.oldPath) diffArgs.push(item.oldPath);
      const { stdout } = await runGit(repoRoot, diffArgs).catch(() => ({ stdout: '' }));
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
        const diffArgs = ['diff', '-M', '--', item.path];
        if (item.oldPath) diffArgs.push(item.oldPath);
        const { stdout } = await runGit(repoRoot, diffArgs).catch(() => ({ stdout: '' }));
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
      repoRoot: allowedRoot,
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
      repoRoot: allowedRoot,
      staged: [],
      unstaged: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function stageGitFiles(
  cwd: string,
  paths?: string[],
  all = false,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  if (all) {
    const args = repo.pathspecPrefix ? ['add', '-A', '--', repo.pathspecPrefix] : ['add', '-A'];
    await runGit(repo.repoRoot, args);
    return;
  }
  const safePaths = (paths ?? []).map((p) => validateRelPath(repo.repoRoot, p, repo.allowedRoot));
  if (safePaths.length === 0) throw new Error('No file paths specified');
  await runGit(repo.repoRoot, ['add', '--', ...safePaths]);
}

export async function unstageGitFiles(
  cwd: string,
  paths?: string[],
  all = false,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  const hasHead = await hasHeadCommit(repo.repoRoot);
  if (all) {
    if (hasHead) {
      const args = repo.pathspecPrefix ? ['reset', '-q', 'HEAD', '--', repo.pathspecPrefix] : ['reset', '-q', 'HEAD'];
      await runGit(repo.repoRoot, args);
    } else {
      const target = repo.pathspecPrefix || '.';
      await runGit(repo.repoRoot, ['rm', '-r', '--cached', '--quiet', '--', target]).catch(() => {});
    }
    return;
  }
  const safePaths = (paths ?? []).map((p) => validateRelPath(repo.repoRoot, p, repo.allowedRoot));
  if (safePaths.length === 0) throw new Error('No file paths specified');
  if (hasHead) {
    await runGit(repo.repoRoot, ['reset', '-q', 'HEAD', '--', ...safePaths]);
  } else {
    await runGit(repo.repoRoot, ['rm', '--cached', '--quiet', '--', ...safePaths]);
  }
}

export async function discardGitFile(
  cwd: string,
  relPath: string,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  const safe = validateRelPath(repo.repoRoot, relPath, repo.allowedRoot);
  const abs = path.resolve(repo.repoRoot, safe);

  // Verify no intermediate symlink traverses outside allowedRoot or into .git / protected dirs
  await assertSafeFilesystemTarget(repo.allowedRoot, abs);

  // Check if file is tracked in the index
  let tracked = true;
  try {
    await runGit(repo.repoRoot, ['ls-files', '--error-unmatch', '--', safe]);
  } catch {
    tracked = false;
  }

  if (tracked) {
    const hasHead = await hasHeadCommit(repo.repoRoot);
    const inHead = hasHead && (await catFileExists(repo.repoRoot, `HEAD:${safe}`));
    let x = ' ';
    let y = ' ';
    const statusRes = await runGit(repo.repoRoot, ['status', '--porcelain=v1', '-z', '--', safe]).catch(() => ({
      stdout: '',
    }));
    const firstToken = statusRes.stdout.split('\0').find((t) => t.length >= 4);
    if (firstToken) {
      x = firstToken[0] || ' ';
      y = firstToken[1] || ' ';
    }

    if (!inHead && x === 'A' && (y === ' ' || y === 'D')) {
      // Newly staged file not yet in HEAD: remove from index and working tree
      await runGit(repo.repoRoot, ['rm', '-f', '--cached', '--ignore-unmatch', '--', safe]);
      const stat = await fs.lstat(abs).catch(() => null);
      if (stat) {
        if (stat.isDirectory()) {
          await fs.rm(abs, { recursive: true, force: true });
        } else {
          await fs.unlink(abs);
        }
      }
      return;
    }

    await runGit(repo.repoRoot, ['checkout', '--', safe]);
  } else {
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
  opts: { stageAll?: boolean; amend?: boolean } = {},
  scope?: WorkspaceFileScope
): Promise<{ sha: string; subject: string }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  const cleanMsg = message.trim();
  if (!cleanMsg) throw new Error('Commit message cannot be empty');

  if (opts.stageAll) {
    await runGit(repo.repoRoot, ['add', '-A']);
  }

  const args = ['commit'];
  if (opts.amend) args.push('--amend');
  args.push('-m', cleanMsg);
  await runGit(repo.repoRoot, args);

  const { stdout } = await runGit(repo.repoRoot, ['log', '-1', '--format=%h%x1f%s']);
  const [sha = '', subject = cleanMsg.split('\n')[0]] = stdout.trim().split('\x1f');
  return { sha, subject };
}

export async function listGitBranches(
  cwd: string,
  scope?: WorkspaceFileScope
): Promise<{ isGitRepo: boolean; branches: GitBranchInfo[] }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) return { isGitRepo: false, branches: [] };

  const { stdout } = await runGit(repo.repoRoot, [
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

export async function checkoutGitBranch(
  cwd: string,
  branch: string,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  const safeBranch = await validateBranchName(repo.repoRoot, branch);
  await runGit(repo.repoRoot, ['checkout', safeBranch]);
}

export async function createGitBranch(
  cwd: string,
  branch: string,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  const safeBranch = await validateBranchName(repo.repoRoot, branch);
  await runGit(repo.repoRoot, ['checkout', '-b', safeBranch]);
}

export async function getGitLog(
  cwd: string,
  limit = 25,
  scope?: WorkspaceFileScope
): Promise<{ isGitRepo: boolean; commits: GitCommitInfo[] }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) return { isGitRepo: false, commits: [] };
  const clamped = Math.max(1, Math.min(80, Math.floor(limit)));
  const scopeArgs = repo.pathspecPrefix ? ['--', repo.pathspecPrefix] : [];
  const { stdout } = await runGit(repo.repoRoot, [
    'log',
    `-n`,
    String(clamped),
    '--format=%H%x1f%h%x1f%s%x1f%an%x1f%cr%x1f%D',
    ...scopeArgs,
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
  sha: string,
  scope?: WorkspaceFileScope
): Promise<{ sha: string; files: GitDiffFile[] }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  if (!isValidSha(sha)) throw new Error('Invalid commit hash');
  const scopeArgs = repo.pathspecPrefix ? ['--', repo.pathspecPrefix] : [];

  const { stdout: statOut } = await runGit(repo.repoRoot, [
    'show',
    '--format=',
    '--name-status',
    '-z',
    '-M',
    sha,
    ...scopeArgs,
  ]);
  const parsedEntries = parseNameStatusZ(statOut, true)
    .filter((entry) => isPathWithin(repo.allowedRoot, path.resolve(repo.repoRoot, entry.path)))
    .slice(0, MAX_DIFF_FILES);

  const files: GitDiffFile[] = [];
  for (const entry of parsedEntries) {
    const safeOldPath =
      entry.oldPath && isPathWithin(repo.allowedRoot, path.resolve(repo.repoRoot, entry.oldPath))
        ? entry.oldPath
        : undefined;
    const patchArgs = ['show', '--format=', '--patch', '-M', sha, '--', entry.path];
    if (safeOldPath) patchArgs.push(safeOldPath);
    const { stdout: patchOut } = await runGit(repo.repoRoot, patchArgs).catch(() => ({ stdout: '' }));
    const diff = clipDiff(patchOut || '(binary or empty patch)');
    const { additions, deletions } = countDiffStats(diff);
    files.push({ path: entry.path, oldPath: safeOldPath, status: entry.status, additions, deletions, diff });
  }
  return { sha, files };
}

export async function listGitStashes(
  cwd: string,
  scope?: WorkspaceFileScope
): Promise<{ isGitRepo: boolean; stashes: GitStashEntry[] }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) return { isGitRepo: false, stashes: [] };
  if (!repo.parentRepoAllowed) return { isGitRepo: true, stashes: [] };
  const { stdout } = await runGit(repo.repoRoot, ['stash', 'list', '--format=%gd%x1f%gs%x1f%cr']).catch(() => ({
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

export async function pushGitStash(
  cwd: string,
  message?: string,
  includeUntracked = true,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  const args = ['stash', 'push'];
  if (includeUntracked) args.push('-u');
  const clean = message?.trim();
  if (clean) args.push('-m', clean);
  await runGit(repo.repoRoot, args);
}

export async function applyGitStash(
  cwd: string,
  index: number,
  pop = false,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  if (!Number.isInteger(index) || index < 0 || index > 500) throw new Error('Invalid stash index');
  await runGit(repo.repoRoot, ['stash', pop ? 'pop' : 'apply', `stash@{${index}}`]);
}

export async function dropGitStash(
  cwd: string,
  index: number,
  scope?: WorkspaceFileScope
): Promise<void> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  requireFullRepoAccess(repo);
  if (!Number.isInteger(index) || index < 0 || index > 500) throw new Error('Invalid stash index');
  await runGit(repo.repoRoot, ['stash', 'drop', `stash@{${index}}`]);
}

/* ==========================================================================
   Per-Prompt Working-Tree Snapshot Engine (Zero Repo Pollution)
   Uses an ephemeral GIT_INDEX_FILE in os.tmpdir() + git write-tree so we never
   mutate the user's real .git/index, HEAD, or git stash!
   ========================================================================== */

export interface WorktreeSnapshot {
  repoRoot: string;
  allowedRoot: string;
  pathspecPrefix: string;
  treeSha: string;
  branch?: string;
}

export async function captureWorktreeSnapshot(
  cwd: string,
  includeUntracked = true,
  scope?: WorkspaceFileScope
): Promise<WorktreeSnapshot | null> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) return null;
  const { repoRoot, allowedRoot, pathspecPrefix } = repo;

  const tmpIndex = path.join(os.tmpdir(), `agy-git-idx-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: tmpIndex };
  try {
    // Seed temporary index from HEAD (or empty index for unborn repos)
    if (await hasHeadCommit(repoRoot)) {
      await runGit(repoRoot, ['read-tree', 'HEAD'], { env, timeout: 5000 });
    }
    // Stage either all files (including untracked) or only tracked modifications within allowed scope
    const addArgs = pathspecPrefix
      ? ['add', includeUntracked ? '-A' : '-u', '--', pathspecPrefix]
      : ['add', includeUntracked ? '-A' : '-u'];
    await runGit(repoRoot, addArgs, { env, timeout: 8000 });
    const [{ stdout: treeOut }, { stdout: branchOut }] = await Promise.all([
      runGit(repoRoot, ['write-tree'], { env, timeout: 5000 }),
      runGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 2000 }).catch(() => ({ stdout: 'HEAD' })),
    ]);
    const treeSha = treeOut.trim();
    if (!isValidSha(treeSha)) return null;
    return {
      repoRoot,
      allowedRoot,
      pathspecPrefix,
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
  const allowedRoot = after.allowedRoot || repoRoot;
  const pathspecPrefix = after.pathspecPrefix || before.pathspecPrefix || '';
  const scopeArgs = pathspecPrefix ? ['--', pathspecPrefix] : [];
  const { stdout: statusOut } = await runGit(repoRoot, [
    'diff',
    '--name-status',
    '-z',
    '-M',
    before.treeSha,
    after.treeSha,
    ...scopeArgs,
  ]);
  const parsedEntries = parseNameStatusZ(statusOut).filter((entry) =>
    isPathWithin(allowedRoot, path.resolve(repoRoot, entry.path))
  );

  if (parsedEntries.length === 0) return null;

  const files: GitDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const entry of parsedEntries.slice(0, MAX_DIFF_FILES)) {
    const safeOldPath =
      entry.oldPath && isPathWithin(allowedRoot, path.resolve(repoRoot, entry.oldPath))
        ? entry.oldPath
        : undefined;
    const diffArgs = ['diff', '-M', before.treeSha, after.treeSha, '--', entry.path];
    if (safeOldPath) diffArgs.push(safeOldPath);
    const { stdout: patchOut } = await runGit(repoRoot, diffArgs).catch(() => ({ stdout: '' }));
    const diff = clipDiff(patchOut || '(binary or empty diff)');
    const { additions, deletions } = countDiffStats(diff);
    totalAdditions += additions;
    totalDeletions += deletions;
    files.push({ path: entry.path, oldPath: safeOldPath, status: entry.status, additions, deletions, diff });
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
  paths?: string[],
  scope?: WorkspaceFileScope
): Promise<{ restored: number; removed: number }> {
  const repo = await resolveScopedRepo(cwd, scope);
  if (!repo) throw new Error('Not a git repository');
  if (!isValidSha(beforeTree)) throw new Error('Invalid snapshot hash');

  let targetPaths: string[];
  if (paths && paths.length > 0) {
    targetPaths = paths.map((p) => validateRelPath(repo.repoRoot, p, repo.allowedRoot));
  } else if (afterTree && isValidSha(afterTree)) {
    const scopeArgs = repo.pathspecPrefix ? ['--', repo.pathspecPrefix] : [];
    const { stdout } = await runGit(repo.repoRoot, [
      'diff',
      '--no-renames',
      '--name-only',
      '-z',
      beforeTree,
      afterTree,
      ...scopeArgs,
    ]);
    targetPaths = stdout
      .split('\0')
      .filter(Boolean)
      .filter((p) => isPathWithin(repo.allowedRoot, path.resolve(repo.repoRoot, p)))
      .map((p) => validateRelPath(repo.repoRoot, p, repo.allowedRoot));
  } else {
    throw new Error('Specify files or afterTree to restore');
  }

  let restored = 0;
  let removed = 0;
  const hasHead = await hasHeadCommit(repo.repoRoot);

  for (const rel of targetPaths) {
    const abs = path.resolve(repo.repoRoot, rel);
    await assertSafeFilesystemTarget(repo.allowedRoot, abs);

    // Check if the file existed in beforeTree
    const existedBefore = await catFileExists(repo.repoRoot, `${beforeTree}:${rel}`);

    if (existedBefore) {
      // Restore ONLY the working tree from beforeTree so pre-existing staged changes in .git/index are preserved
      await runGit(repo.repoRoot, ['restore', '--source', beforeTree, '--worktree', '--', rel]);
      restored++;
    } else {
      // File was newly created during the prompt — remove it cleanly from worktree (and index only if not in HEAD)
      const inHead = hasHead && (await catFileExists(repo.repoRoot, `HEAD:${rel}`));
      if (!inHead) {
        await runGit(repo.repoRoot, ['rm', '-f', '--cached', '--ignore-unmatch', '--', rel]).catch(() => {});
      }
      const stat = await fs.lstat(abs).catch(() => null);
      if (stat) {
        if (stat.isDirectory()) {
          await fs.rm(abs, { recursive: true, force: true });
        } else {
          await fs.unlink(abs);
        }
      }
      removed++;
    }
  }

  return { restored, removed };
}
