import { execFile, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildEnrichedEnv, stopChild } from './acp-bridge.js';
import { parseAppearance } from '../src/data/appearance.js';
import { parseGitPreferences } from '../src/data/git.js';
import type {
  AccessPolicy,
  AgySettingsData,
  ConversationWidth,
  GitDiffFile,
  GitDiffResponse,
  QueuedMessagePolicy,
  QuotaUsageResponse,
  ToolExecutionPolicy,
  WorkspaceFileEntry,
} from '../src/types/acp.js';

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.turbo',
  'coverage',
  '.DS_Store',
]);

export async function listWorkspaceFiles(
  cwd: string,
  query = '',
  limit = 80
): Promise<WorkspaceFileEntry[]> {
  const root = path.resolve(cwd);
  const results: WorkspaceFileEntry[] = [];
  const lowerQuery = query.trim().toLowerCase();

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 5 || results.length >= limit * 3) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;

      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(root, fullPath);

      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        if (!lowerQuery || relativePath.toLowerCase().includes(lowerQuery)) {
          let size = 0;
          try {
            const st = await fs.stat(fullPath);
            size = st.size;
          } catch {
            // ignore
          }
          results.push({
            path: fullPath,
            relativePath,
            name: entry.name,
            ext: path.extname(entry.name).toLowerCase(),
            size,
          });
        }
      }
    }
  }

  await walk(root, 0);

  results.sort((a, b) => {
    if (lowerQuery) {
      const aStarts = a.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });

  return results.slice(0, limit);
}

export class WorkspaceAccessError extends Error {
  constructor() {
    super('This path is outside the permitted workspace files.');
  }
}

function comparablePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'darwin' ? resolved.normalize('NFC').toLowerCase() : resolved;
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(comparablePath(root), comparablePath(target));
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function isFilesystemRoot(target: string): boolean {
  const resolved = path.resolve(target);
  return path.dirname(resolved) === resolved;
}

async function resolveRealPrefix(target: string): Promise<string> {
  const abs = path.resolve(target);
  try {
    return await fs.realpath(abs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return abs;
  }
  const parent = path.dirname(abs);
  if (parent === abs) return abs;
  return path.join(await resolveRealPrefix(parent), path.basename(abs));
}

function isProtectedLexical(candidate: string, home: string, standaloneRoot: string): boolean {
  const sshRoot = path.join(home, '.ssh');
  if (isWithin(sshRoot, candidate)) return true;
  const geminiRoot = path.join(home, '.gemini');
  if (isWithin(geminiRoot, candidate)) {
    return !isStandaloneCwd(candidate, standaloneRoot);
  }
  return false;
}

async function isProtectedCanonical(realTarget: string, standaloneRoot: string): Promise<boolean> {
  const home = os.homedir();
  const homeReal = await fs.realpath(home).catch(() => path.resolve(home));
  const sshPath = path.join(home, '.ssh');
  const sshReal = await fs.realpath(sshPath).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return path.join(homeReal, '.ssh');
  });
  if (isWithin(sshReal, realTarget)) return true;

  const geminiPath = path.join(home, '.gemini');
  const geminiReal = await fs.realpath(geminiPath).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return path.join(homeReal, '.gemini');
  });
  if (isWithin(geminiReal, realTarget)) {
    const standaloneReal = await resolveRealPrefix(standaloneRoot);
    return !isStandaloneCwd(realTarget, standaloneReal);
  }
  return false;
}

export async function isProtectedPath(candidate: string, standaloneRoot = getStandaloneRoot()): Promise<boolean> {
  const abs = path.resolve(candidate);
  const home = os.homedir();
  if (isProtectedLexical(abs, home, standaloneRoot)) return true;
  const real = await resolveRealPrefix(abs);
  return isProtectedCanonical(real, standaloneRoot);
}

export async function assertPermittedWorkspaceRoot(
  cwd: string,
  standaloneRoot = getStandaloneRoot()
): Promise<string> {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) {
    throw new WorkspaceAccessError();
  }
  const resolved = path.resolve(cwd);
  if (isFilesystemRoot(resolved)) {
    throw new WorkspaceAccessError();
  }
  if (await isProtectedPath(resolved, standaloneRoot)) {
    throw new WorkspaceAccessError();
  }
  const real = await resolveRealPrefix(resolved);
  if (isFilesystemRoot(real)) {
    throw new WorkspaceAccessError();
  }
  return real;
}

export class WorkspaceFileScope {
  private readonly openedRoots = new Set<string>();
  constructor(private readonly defaultCwd: string) {}

  async approve(cwd: string): Promise<void> {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new WorkspaceAccessError();
    const resolved = path.resolve(cwd);
    const standaloneRoot = getStandaloneRoot();
    if (isFilesystemRoot(resolved) || isProtectedLexical(resolved, os.homedir(), standaloneRoot)) {
      throw new WorkspaceAccessError();
    }
    const real = await fs.realpath(resolved);
    if (isFilesystemRoot(real) || (await isProtectedCanonical(real, standaloneRoot))) {
      throw new WorkspaceAccessError();
    }
    if (!(await fs.stat(real)).isDirectory()) throw new Error('Not a workspace directory');
    this.openedRoots.add(real);
  }

  async resolve(candidate: string): Promise<string> {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) throw new WorkspaceAccessError();
    const home = os.homedir();
    const standaloneRoot = getStandaloneRoot();
    if (isProtectedLexical(candidate, home, standaloneRoot)) throw new WorkspaceAccessError();
    const real = await fs.realpath(candidate);
    if (await isProtectedCanonical(real, standaloneRoot)) throw new WorkspaceAccessError();
    if ([...this.openedRoots].some((root) => isWithin(root, real))) return real;
    if (path.isAbsolute(this.defaultCwd)) {
      const defaultReal = await fs.realpath(this.defaultCwd).catch(() => null);
      if (defaultReal && !isFilesystemRoot(defaultReal) && isWithin(defaultReal, real)) return real;
    }
    const gui = await readJsonStrict(GUI_SETTINGS_PATH).catch(() => ({} as Record<string, unknown>));
    for (const root of asStringArray(gui.workspaces)) {
      if (!path.isAbsolute(root)) continue;
      // A removed or unmounted workspace must not prevent access to a different, valid one.
      const canonical = await fs.realpath(root).catch(() => null);
      if (canonical && !isFilesystemRoot(canonical) && isWithin(canonical, real)) return real;
    }
    throw new WorkspaceAccessError();
  }
}

export class WorkspaceImageError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function readWorkspaceBytes(filePath: string, scope: WorkspaceFileScope, limit: number, truncate: boolean) {
  const resolved = await scope.resolve(filePath);
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new WorkspaceAccessError();
  const handle = await fs.open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || await fs.realpath(resolved) !== resolved) {
      throw new WorkspaceAccessError();
    }
    if (!truncate && opened.size > limit) throw new WorkspaceImageError(413, 'Image exceeds the preview size limit');
    const bytes = Buffer.alloc(Math.min(opened.size, limit));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { path: resolved, size: opened.size, bytes: bytes.subarray(0, offset), truncated: opened.size > offset };
  } finally {
    await handle.close();
  }
}

export async function readWorkspaceFile(filePath: string, scope: WorkspaceFileScope) {
  const { path: resolved, size, bytes, truncated } = await readWorkspaceBytes(filePath, scope, 180_000, true);
  return { path: resolved, name: path.basename(resolved), size, truncated,
    content: new TextDecoder().decode(bytes, { stream: truncated }) };
}

export function imageContentType(bytes: Buffer, filename: string) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  const header = bytes.toString('latin1', 0, 32);
  if (/^GIF8[79]a/.test(header)) return 'image/gif';
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp';
  if (header.slice(4, 8) === 'ftyp' && /avi[fs]/.test(header.slice(8))) return 'image/avif';
  if (header.startsWith('BM')) return 'image/bmp';
  if (bytes.subarray(0, 4).toString('hex') === '00000100') return 'image/x-icon';
  if (path.extname(filename).toLowerCase() === '.svg' && /<svg[\s/>]/.test(bytes.toString('utf8', 0, 4096))) return 'image/svg+xml';
  throw new WorkspaceImageError(415, 'Unsupported image format');
}

export async function readWorkspaceImage(target: string, cwd: string, scope: WorkspaceFileScope) {
  if (!path.isAbsolute(cwd) || !target || target.startsWith('//') || /[\x00-\x1f\x7f]/.test(target)) {
    throw new WorkspaceImageError(400, 'Invalid image path');
  }
  const file = target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(cwd, target);
  const { bytes, path: resolved } = await readWorkspaceBytes(file, scope, 32 * 1024 * 1024, false);
  return { bytes, mimeType: imageContentType(bytes, resolved) };
}

export async function getGitDiff(cwd: string, scope: WorkspaceFileScope): Promise<GitDiffResponse> {
  const root = await fs.realpath(path.resolve(cwd)).catch(() => path.resolve(cwd));
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
  let repoRoot: string;
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.quotepath=false', 'rev-parse', '--show-toplevel'],
      { cwd: root, env: gitEnv }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { isGitRepo: false, files: [] };
    repoRoot = await fs.realpath(trimmed).catch(() => trimmed);
  } catch {
    return { isGitRepo: false, files: [] };
  }

  try {
    const relPrefix = path.relative(repoRoot, root).split(path.sep).join('/');
    const scopeArgs = relPrefix && relPrefix !== '.' ? ['--', relPrefix] : [];
    const [branchOut, statusOut] = await Promise.all([
      execFileAsync('git', ['-c', 'core.quotepath=false', 'rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: repoRoot,
        env: gitEnv,
      }).catch(() => ({
        stdout: 'HEAD',
      })),
      execFileAsync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z', '-uall', ...scopeArgs], {
        cwd: repoRoot,
        env: gitEnv,
      }),
    ]);

    const branch = branchOut.stdout.trim() || 'main';
    const tokens = statusOut.stdout.split('\0').filter((t) => t.length > 0);
    const entries: Array<{ status: string; relPath: string; oldPath?: string }> = [];
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      const x = entry[0] || ' ';
      const y = entry[1] || ' ';
      const relPath = entry.slice(3);
      let oldPath: string | undefined;
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        oldPath = tokens[i + 1];
        i++;
      }
      if (!relPath) continue;
      const absTarget = path.resolve(repoRoot, relPath);
      if (!isWithin(root, absTarget)) continue;
      const status = `${x}${y}`.trim() || 'M';
      entries.push({ status, relPath, oldPath });
    }

    const files: GitDiffFile[] = [];
    for (const { status, relPath, oldPath } of entries.slice(0, 40)) {
      let diff = '';

      if (status === '??') {
        try {
          const { content } = await readWorkspaceFile(path.join(repoRoot, relPath), scope);
          const previewLines = content.split('\n').slice(0, 120);
          diff =
            `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${previewLines.length} @@\n` +
            previewLines.map((l) => `+${l}`).join('\n');
        } catch {
          diff = `(binary or unreadable untracked file: ${relPath})`;
        }
      } else {
        const pathArgs = oldPath && isWithin(root, path.resolve(repoRoot, oldPath)) ? [relPath, oldPath] : [relPath];
        try {
          const { stdout } = await execFileAsync(
            'git',
            ['-c', 'core.quotepath=false', 'diff', '-M', 'HEAD', '--', ...pathArgs],
            {
              cwd: repoRoot,
              env: gitEnv,
              maxBuffer: 2 * 1024 * 1024,
            }
          );
          diff = stdout || '(no unstaged textual diff)';
        } catch {
          const { stdout } = await execFileAsync(
            'git',
            ['-c', 'core.quotepath=false', 'diff', '-M', '--', ...pathArgs],
            {
              cwd: repoRoot,
              env: gitEnv,
              maxBuffer: 2 * 1024 * 1024,
            }
          ).catch(() => ({ stdout: '' }));
          diff = stdout || '(no textual diff)';
        }
      }

      let additions = 0;
      let deletions = 0;
      for (const dl of diff.split('\n')) {
        if (dl.startsWith('+') && !dl.startsWith('+++')) additions++;
        if (dl.startsWith('-') && !dl.startsWith('---')) deletions++;
      }

      files.push({ path: relPath, oldPath, status, additions, deletions, diff });
    }

    return { isGitRepo: true, branch, files };
  } catch (err) {
    return {
      isGitRepo: true,
      files: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function pickFolderMacOS(): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await execFileAsync('osascript', [
      '-e',
      'POSIX path of (choose folder with prompt "Select Antigravity Workspace Folder")',
    ]);
    const picked = stdout.trim().replace(/\/+$/, '');
    return picked || null;
  } catch {
    // User clicked Cancel
    return null;
  }
}

async function fetchAgyUsage(trackChild: (child: ChildProcess | null) => void): Promise<QuotaUsageResponse> {
  const fetchedAt = new Date().toISOString();
  try {
    const command = execFileAsync('agy', ['usage', '--json'], {
      timeout: 20_000,
      maxBuffer: 1024 * 1024,
      env: buildEnrichedEnv(),
    });
    trackChild(command.child);
    const { stdout } = await command;
    const parsed = JSON.parse(stdout.trim()) as {
      status?: string;
      response?: string;
      command?: {
        data?: {
          description?: string;
          groups?: QuotaUsageResponse['groups'];
        };
      };
    };
    const data = parsed.command?.data;
    return {
      ok: true,
      description: data?.description,
      groups: data?.groups ?? [],
      rawText: parsed.response,
      fetchedAt,
    };
  } catch (err) {
    return {
      ok: false,
      groups: [],
      fetchedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    trackChild(null);
  }
}

export interface UsageReadOptions {
  /** Bypass cached freshness window and run a fresh fetch (still shares an active in-flight fetch). */
  force?: boolean;
  /** Return last cached ok snapshot immediately if stale and refresh asynchronously in the background. */
  staleWhileRevalidate?: boolean;
  /** Override freshness window in milliseconds (defaults to 3_000). */
  freshMs?: number;
}

export interface UsageReaderConfig {
  /** Default freshness window in milliseconds (defaults to 3_000). */
  defaultFreshMs?: number;
  /** Invoked whenever a fresh fetch completes with ok === true. */
  onUpdate?: (result: QuotaUsageResponse) => void;
  /** Invoked whenever the background/in-flight refreshing state changes. */
  onRefreshingChange?: (refreshing: boolean) => void;
}

export interface UsageReader {
  (options?: UsageReadOptions): Promise<QuotaUsageResponse>;
  peek(): QuotaUsageResponse | null;
  getLastFetchedAt(): number | null;
  isRefreshing(): boolean;
  refreshInBackground(options?: { force?: boolean; freshMs?: number }): void;
}

export function createUsageReader(
  fetchUsage: () => Promise<QuotaUsageResponse>,
  config: UsageReaderConfig = {},
): UsageReader {
  const defaultFreshMs = config.defaultFreshMs ?? 3_000;
  let inFlight: Promise<QuotaUsageResponse> | undefined;
  let cached: { result: QuotaUsageResponse; updatedAt: number } | undefined;
  let lastGood: { result: QuotaUsageResponse; updatedAt: number } | undefined;
  let pendingFollowUp = false;

  const startFetch = (): Promise<QuotaUsageResponse> => {
    if (inFlight) return inFlight;
    config.onRefreshingChange?.(true);
    let run: Promise<QuotaUsageResponse>;
    try {
      run = Promise.resolve(fetchUsage())
        .then((result) => {
          const now = Date.now();
          if (result.ok) {
            cached = { result, updatedAt: now };
            lastGood = { result, updatedAt: now };
            config.onUpdate?.(result);
          }
          return result;
        })
        .finally(() => {
          inFlight = undefined;
          if (pendingFollowUp) {
            pendingFollowUp = false;
            void startFetch().catch(() => {});
            return;
          }
          config.onRefreshingChange?.(false);
        });
    } catch (err) {
      inFlight = undefined;
      pendingFollowUp = false;
      config.onRefreshingChange?.(false);
      return Promise.reject(err);
    }
    inFlight = run;
    return run;
  };

  const getUsage = (options: UsageReadOptions = {}): Promise<QuotaUsageResponse> => {
    const freshMs = options.freshMs ?? defaultFreshMs;
    const now = Date.now();
    if (!options.force && cached && now < cached.updatedAt + freshMs) {
      return Promise.resolve(cached.result);
    }
    if (!options.force && options.staleWhileRevalidate && lastGood) {
      if (now >= lastGood.updatedAt + freshMs) {
        void startFetch().catch(() => {});
        return Promise.resolve({
          ...lastGood.result,
          stale: true,
          refreshing: true,
        });
      }
      return Promise.resolve(lastGood.result);
    }
    if (options.force && inFlight) {
      // Wait for current run if already started; if it started before a turn finished,
      // refreshInBackground uses pendingFollowUp to queue a follow-up check.
      return inFlight;
    }
    return startFetch();
  };

  getUsage.peek = () => lastGood?.result ?? null;
  getUsage.getLastFetchedAt = () => lastGood?.updatedAt ?? null;
  getUsage.isRefreshing = () => Boolean(inFlight);
  getUsage.refreshInBackground = (options: { force?: boolean; freshMs?: number } = {}) => {
    const freshMs = options.freshMs ?? defaultFreshMs;
    const now = Date.now();
    if (!options.force && lastGood && now < lastGood.updatedAt + freshMs) return;
    if (inFlight) {
      if (options.force) pendingFollowUp = true;
      return;
    }
    void startFetch().catch(() => {});
  };

  return getUsage;
}

export function createAgyUsageService(config: UsageReaderConfig = {}) {
  let child: ChildProcess | null = null;
  let closed = false;
  const read = createUsageReader(
    async () => {
      if (closed) throw new Error('Usage service is closed');
      return fetchAgyUsage((current) => {
        child = current;
      });
    },
    config,
  );
  return {
    read,
    peek: () => read.peek(),
    getLastFetchedAt: () => read.getLastFetchedAt(),
    isRefreshing: () => read.isRefreshing(),
    refreshInBackground: (options?: { force?: boolean; freshMs?: number }) => {
      if (closed) return;
      read.refreshInBackground(options);
    },
    stop() {
      closed = true;
      return stopChild(child);
    },
  };
}

const CLI_SETTINGS_PATH = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
const DESKTOP_CONFIG_PATH = path.join(os.homedir(), '.gemini', 'config', 'config.json');
const GUI_SETTINGS_PATH = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'gui-settings.json');

async function readJsonStrict(filePath: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON in ' + filePath + '. The file was not overwritten.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected a settings object in ' + filePath + '. The file was not overwritten.');
  }
  return parsed as Record<string, unknown>;
}

function mapAutoExecPolicy(raw: unknown): ToolExecutionPolicy {
  const s = String(raw || '').toLowerCase();
  if (s.includes('always') || s === 'always-proceed') return 'always-proceed';
  if (s.includes('strict')) return 'strict';
  if (s.includes('review') || s.includes('ask')) return 'request-review';
  return 'proceed-in-sandbox';
}

function mapAccessPolicy(raw: unknown, fallbackAllow?: boolean): AccessPolicy {
  const s = String(raw || '').toLowerCase();
  if (s.includes('deny') || s === 'false') return 'deny';
  if (s.includes('allow') || s === 'true') return 'allow';
  if (s.includes('ask')) return 'ask';
  return fallbackAllow ? 'allow' : 'ask';
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function asStringArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

function sanitizeRuleList(raw: unknown, maxItems = 200): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.replace(/[\x00-\x1f\x7f]/g, '').trim();
    if (!clean || clean.length > 512 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function checkedRules(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error('A permission rule list must be an array.');
  const rules = sanitizeRuleList(raw);
  if (raw.length !== rules.length || raw.some((item, index) => item !== rules[index])) {
    throw new Error('Unable to save the complete rule list. No rules were changed.');
  }
  return rules;
}

async function writeJsonAtomic0600(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + '.tmp.' + randomUUID();
  const handle = await fs.open(tmpPath, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
    } finally {
      await handle.close();
    }
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}

// Serialize the whole read/merge/rename transaction, not just the final rename.
const writeTails = new Map<string, Promise<void>>();
function updateSettingsFile(filePath: string, merge: (existing: Record<string, unknown>) => Record<string, unknown>) {
  const tail = writeTails.get(filePath) ?? Promise.resolve();
  const update = tail.then(async () => {
    const existing = await readJsonStrict(filePath);
    await writeJsonAtomic0600(filePath, merge(existing));
  });
  // A failed save is reported to its caller but must not poison later saves.
  writeTails.set(filePath, update.catch(() => {}));
  return update;
}

const VALID_CONVERSATION_WIDTHS = new Set<ConversationWidth>(['compact', 'standard', 'wide', 'full']);

function sanitizeProjectNotes(
  raw: unknown,
  strict = false
): Record<string, { preferredWidth?: ConversationWidth }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict) throw new Error('projectNotes must be an object.');
    return {};
  }
  const out: Record<string, { preferredWidth?: ConversationWidth }> = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > 512 || /[\x00-\x1f\x7f]/.test(cleanKey)) {
      if (strict) throw new Error('Invalid projectNotes key.');
      continue;
    }
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      if (strict) throw new Error(`Invalid projectNotes entry for ${cleanKey}.`);
      continue;
    }
    const obj = val as Record<string, unknown>;
    const entry: { preferredWidth?: ConversationWidth } = {};
    if (obj.preferredWidth !== undefined) {
      if (typeof obj.preferredWidth !== 'string' || !VALID_CONVERSATION_WIDTHS.has(obj.preferredWidth as ConversationWidth)) {
        if (strict) throw new Error(`Invalid preferredWidth for ${cleanKey}.`);
      } else {
        entry.preferredWidth = obj.preferredWidth as ConversationWidth;
      }
    }
    out[cleanKey] = entry;
    count++;
    if (count >= 200) break;
  }
  return out;
}

export async function getAgySettings(): Promise<AgySettingsData> {
  const [cli, desktop, gui] = await Promise.all([
    readJsonStrict(CLI_SETTINGS_PATH),
    readJsonStrict(DESKTOP_CONFIG_PATH),
    readJsonStrict(GUI_SETTINGS_PATH),
  ]);

  const userSettings =
    desktop.userSettings && typeof desktop.userSettings === 'object'
      ? (desktop.userSettings as Record<string, unknown>)
      : {};
  const cliPerms =
    cli.permissions && typeof cli.permissions === 'object'
      ? (cli.permissions as Record<string, unknown>)
      : {};
  const rawPlugins =
    desktop.plugins && typeof desktop.plugins === 'object'
      ? (desktop.plugins as Record<string, unknown>)
      : {};

  const plugins = Object.entries(rawPlugins).map(([name, val]) => ({
    name,
    enabled: Boolean(val && typeof val === 'object' && (val as Record<string, unknown>).enabled),
  }));

  const queuedRaw = cli.queuedMessages ?? userSettings.queuedMessageDeliveryStrategy ?? 'queue';
  const queuedMessages: QueuedMessagePolicy = queuedRaw === 'queue' || String(queuedRaw).toLowerCase().includes('next')
    ? 'next-invocation' : 'send-immediately';

  const projectNotes = sanitizeProjectNotes(gui.projectNotes, false);

  return {
    desktopSecurity: {
      autoExecutionPolicy: mapAutoExecPolicy(userSettings.autoExecutionPolicy),
      terminalSandbox:
        typeof userSettings.enableTerminalSandbox === 'boolean'
          ? userSettings.enableTerminalSandbox
          : null,
      nonWorkspaceFileAccessPolicy: mapAccessPolicy(
        userSettings.nonWorkspaceFileAccessPolicy,
        false
      ),
      permissionPreset:
        typeof userSettings.permissionPreset === 'string'
          ? userSettings.permissionPreset
          : undefined,
      configured: Object.keys(userSettings).length > 0,
    },
    allowNonWorkspaceAccess:
      typeof cli.allowNonWorkspaceAccess === 'boolean' ? cli.allowNonWorkspaceAccess : false,
    queuedMessages,
    verboseSteps:
      cli.verbosity === 'high' ||
      (cli.verbosity === undefined && Boolean(userSettings.verboseConversationSteps)),
    appearance: parseAppearance(gui.appearance),
    git: parseGitPreferences(gui.git),
    notifications: typeof gui.notifications === 'boolean' ? gui.notifications : true,
    keepComputerAwake: typeof gui.keepComputerAwake === 'boolean' ? gui.keepComputerAwake : false,
    autoCheckUpdates: typeof gui.autoCheckUpdates === 'boolean' ? gui.autoCheckUpdates : true,
    workspaces: asStringArray(gui.workspaces),
    sessionOrder: asStringArray(gui.sessionOrder),
    allowList: asStringArray(cliPerms.allow),
    denyList: asStringArray(cliPerms.deny),
    trustedWorkspaces: asStringArray(cli.trustedWorkspaces),
    projectNotes,
    plugins,
    remoteControlHostname:
      typeof userSettings.remoteControlHostname === 'string'
        ? userSettings.remoteControlHostname
        : undefined,
    configPaths: {
      cliSettings: CLI_SETTINGS_PATH,
      desktopConfig: DESKTOP_CONFIG_PATH,
      guiSettings: GUI_SETTINGS_PATH,
    },
  };
}

export async function readLastUsedSessions(): Promise<Record<string, string>> {
  const gui = await readJsonStrict(GUI_SETTINGS_PATH);
  return Object.fromEntries(Object.entries(asObject(gui.lastUsedSessions))
    .filter((entry): entry is [string, string] => path.isAbsolute(entry[0]) && typeof entry[1] === 'string'));
}

export function rememberSession(cwd: string, sessionId: string): Promise<void> {
  if (!path.isAbsolute(cwd) || !sessionId) throw new Error('Invalid workspace or session');
  return updateSettingsFile(GUI_SETTINGS_PATH, existing => ({
    ...existing, lastUsedSessions: { ...asObject(existing.lastUsedSessions), [path.resolve(cwd)]: sessionId },
  }));
}

export async function readSessionTitles(): Promise<Record<string, string>> {
  const gui = await readJsonStrict(GUI_SETTINGS_PATH);
  return Object.fromEntries(
    Object.entries(asObject(gui.sessionTitles)).filter(
      (entry): entry is [string, string] =>
        typeof entry[0] === 'string' && entry[0].length > 0 && typeof entry[1] === 'string' && entry[1].trim().length > 0,
    ),
  );
}

export async function saveSessionTitle(sessionId: string, rawTitle: string): Promise<string> {
  const id = sessionId.trim();
  if (!id || id.length > 256) throw new Error('Invalid session ID');
  const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 160);
  await updateSettingsFile(GUI_SETTINGS_PATH, (existing) => {
    const nextTitles = { ...asObject(existing.sessionTitles) } as Record<string, unknown>;
    if (title) {
      nextTitles[id] = title;
    } else {
      delete nextTitles[id];
    }
    return { ...existing, sessionTitles: nextTitles };
  });
  return title;
}

const SAFE_SESSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function isValidSessionId(sessionId: string): boolean {
  return SAFE_SESSION_ID_RE.test(sessionId);
}

export async function cleanupDeletedSessionMetadata(sessionId: string): Promise<void> {
  const id = sessionId.trim();
  if (!id) return;
  await updateSettingsFile(GUI_SETTINGS_PATH, (existing) => {
    const nextTitles = { ...asObject(existing.sessionTitles) } as Record<string, unknown>;
    delete nextTitles[id];

    const rawLast = asObject(existing.lastUsedSessions);
    const nextLast: Record<string, unknown> = {};
    for (const [cwd, savedId] of Object.entries(rawLast)) {
      if (savedId !== id) nextLast[cwd] = savedId;
    }

    const nextOrder = Array.isArray(existing.sessionOrder)
      ? existing.sessionOrder.filter((item): item is string => typeof item === 'string' && item !== id)
      : undefined;

    return {
      ...existing,
      sessionTitles: nextTitles,
      lastUsedSessions: nextLast,
      ...(nextOrder !== undefined ? { sessionOrder: nextOrder } : {}),
    };
  });
}

export async function deleteSavedConversation(
  sessionId: string,
): Promise<{ existedOnDisk: boolean }> {
  const id = sessionId.trim();
  if (!isValidSessionId(id)) {
    throw new Error('Invalid session ID');
  }
  try {
    await execFileAsync('agy', ['conversations', 'clean', '--yes', id], {
      timeout: 15_000,
      maxBuffer: 512 * 1024,
      env: buildEnrichedEnv(),
    });
    return { existedOnDisk: true };
  } catch (err) {
    const execErr = err as { stderr?: string; stdout?: string; message?: string };
    const detail = `${execErr.stderr ?? ''} ${execErr.stdout ?? ''} ${execErr.message ?? ''}`.trim();
    if (/not found/i.test(detail)) {
      return { existedOnDisk: false };
    }
    throw new Error(detail || 'Failed to delete conversation');
  }
}

export function getStandaloneRoot(override?: string): string {
  const raw =
    override ||
    process.env.AGY_STANDALONE_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity-cli', 'standalone');
  return path.resolve(raw);
}

export function isStandaloneCwd(cwd: string, standaloneRoot = getStandaloneRoot()): boolean {
  if (typeof cwd !== 'string' || !cwd.trim()) return false;
  const root = comparablePath(standaloneRoot);
  const target = comparablePath(cwd);
  const rel = path.relative(root, target);
  return Boolean(rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

export async function createStandaloneWorkspaceDir(
  standaloneRoot = getStandaloneRoot()
): Promise<string> {
  const root = path.resolve(standaloneRoot);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
  const dir = path.join(root, `${stamp}-${suffix}`);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export async function cleanupStandaloneWorkspaceDir(
  cwd: string,
  standaloneRoot = getStandaloneRoot()
): Promise<boolean> {
  if (!isStandaloneCwd(cwd, standaloneRoot)) return false;
  const root = path.resolve(standaloneRoot);
  const target = path.resolve(cwd);
  if (path.dirname(target) !== root) return false;
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return false;
  await fs.rm(target, { recursive: true, force: true });
  return true;
}

export async function pruneEmptyStandaloneDirs(
  keepCwds: Iterable<string>,
  standaloneRoot = getStandaloneRoot(),
  minAgeMs = 5 * 60_000
): Promise<number> {
  const root = path.resolve(standaloneRoot);
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  if (!entries.length) return 0;
  const keep = new Set<string>();
  for (const cwd of keepCwds) {
    if (typeof cwd === 'string' && cwd.trim()) keep.add(path.resolve(cwd));
  }
  const now = Date.now();
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const full = path.join(root, entry.name);
    if (keep.has(full)) continue;
    try {
      const stat = await fs.stat(full);
      if (minAgeMs > 0 && now - stat.mtimeMs < minAgeMs) continue;
      const children = await fs.readdir(full);
      if (children.length === 0) {
        await fs.rmdir(full);
        removed += 1;
      }
    } catch {
      // Ignore concurrent creation or deletion
    }
  }
  return removed;
}

export async function saveAgySettings(
  patch: Partial<AgySettingsData>
): Promise<AgySettingsData> {
  const guiPatch: Record<string, unknown> = {};
  const cliPatch: Record<string, unknown> = {};
  for (const field of ['notifications', 'keepComputerAwake', 'autoCheckUpdates'] as const) {
    if (typeof patch[field] === 'boolean') guiPatch[field] = patch[field];
  }
  if (patch.workspaces !== undefined) {
    if (!Array.isArray(patch.workspaces)) {
      throw new Error('Workspaces must be an array of directory paths.');
    }
    const cleanedWorkspaces = sanitizeRuleList(patch.workspaces);
    const validated: string[] = [];
    for (const rawWorkspace of cleanedWorkspaces) {
      if (!path.isAbsolute(rawWorkspace)) continue;
      await assertPermittedWorkspaceRoot(rawWorkspace);
      validated.push(rawWorkspace);
    }
    guiPatch.workspaces = validated;
  }
  if (patch.sessionOrder !== undefined) {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const raw of sanitizeRuleList(patch.sessionOrder, 500)) {
      if (seen.has(raw) || raw.length > 256) continue;
      seen.add(raw);
      deduped.push(raw);
      if (deduped.length >= 500) break;
    }
    guiPatch.sessionOrder = deduped;
  }
  let sanitizedProjectNotes: Record<string, { preferredWidth?: ConversationWidth }> | undefined;
  if (patch.projectNotes !== undefined) {
    sanitizedProjectNotes = sanitizeProjectNotes(patch.projectNotes, true);
    guiPatch.projectNotes = sanitizedProjectNotes;
  }
  const appearance = parseAppearance(patch.appearance);
  if (Object.keys(appearance).length) guiPatch.appearance = appearance;
  const git = parseGitPreferences(patch.git);
  if (Object.keys(git).length) guiPatch.git = git;

  if (typeof patch.allowNonWorkspaceAccess === 'boolean') cliPatch.allowNonWorkspaceAccess = patch.allowNonWorkspaceAccess;
  if (patch.queuedMessages === 'next-invocation') cliPatch.queuedMessages = 'queue';
  if (patch.queuedMessages === 'send-immediately') cliPatch.queuedMessages = 'send-immediately';
  if (typeof patch.verboseSteps === 'boolean') cliPatch.verbosity = patch.verboseSteps ? 'high' : 'medium';
  if (patch.trustedWorkspaces !== undefined) {
    cliPatch.trustedWorkspaces = sanitizeRuleList(patch.trustedWorkspaces).filter((p) => path.isAbsolute(p));
  }
  const permissions: Record<string, unknown> = {};
  if (patch.allowList !== undefined) permissions.allow = checkedRules(patch.allowList);
  if (patch.denyList !== undefined) permissions.deny = checkedRules(patch.denyList);
  if (Object.keys(permissions).length) cliPatch.permissions = permissions;

  // Validate all sources represented in the response before committing either file.
  // The queued merge re-reads the changed file to incorporate intervening saves.
  await getAgySettings();
  const updates: Promise<void>[] = [];
  if (Object.keys(guiPatch).length) {
    updates.push(updateSettingsFile(GUI_SETTINGS_PATH, (existing) => {
      const next = { ...existing, ...guiPatch };
      if (guiPatch.appearance) next.appearance = { ...asObject(existing.appearance), ...appearance };
      if (guiPatch.git) next.git = { ...asObject(existing.git), ...git };
      if (sanitizedProjectNotes) {
        next.projectNotes = { ...sanitizeProjectNotes(existing.projectNotes, false), ...sanitizedProjectNotes };
      }
      return next;
    }));
  }
  if (Object.keys(cliPatch).length) {
    updates.push(updateSettingsFile(CLI_SETTINGS_PATH, (existing) => {
      const next = { ...existing, ...cliPatch };
      if (cliPatch.permissions) next.permissions = { ...asObject(existing.permissions), ...permissions };
      return next;
    }));
  }
  await Promise.all(updates);
  return getAgySettings();
}

export async function validateWorkspaceDir(rawInput: string): Promise<{
  ok: boolean;
  path?: string;
  name?: string;
  isGitRepo?: boolean;
  branch?: string;
  error?: string;
}> {
  const trimmed = rawInput.trim();
  if (!trimmed) return { ok: false, error: 'Path is empty' };
  const expanded = trimmed.startsWith('~/')
    ? path.join(os.homedir(), trimmed.slice(2))
    : trimmed === '~'
      ? os.homedir()
      : trimmed;
  const resolved = path.resolve(expanded);
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      return { ok: false, error: 'Not a directory' };
    }
    let isGitRepo = false;
    let branch: string | undefined;
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: resolved,
        timeout: 2000,
      });
      isGitRepo = true;
      branch = stdout.trim() || undefined;
    } catch {
      // Not a git repository
    }
    return {
      ok: true,
      path: resolved,
      name: path.basename(resolved) || resolved,
      isGitRepo,
      branch,
    };
  } catch {
    return { ok: false, error: `Directory not found: ${rawInput}` };
  }
}
