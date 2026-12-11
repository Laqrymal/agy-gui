import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { NEW_SESSION_MODE, type AuthMethodInfo, type AuthStatusResponse, type ConfigOption } from '../src/types/acp.js';

export function buildAcpSpawnArgs(env: NodeJS.ProcessEnv = process.env): string[] {
  // Default single-process mode reuses the warmed auth/model cache so new sessions
  // open in ~7ms instead of cold-booting a ~300MB worker per session (~3-18s).
  // Set AGY_ACP_PROCESS_PER_SESSION=1 to opt back into isolated OS workers.
  return env.AGY_ACP_PROCESS_PER_SESSION === '1' ? ['acp', '--process-per-session'] : ['acp'];
}

export function buildEnrichedEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.gemini', 'antigravity-cli', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  const existing = (process.env.PATH || '').split(':').filter(Boolean);
  const merged = [...new Set([...extraPaths, ...existing])].join(':');
  return { ...process.env, PATH: merged };
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

const CONTROL_TIMEOUT_MS: Record<string, number | undefined> = {
  initialize: 20_000,
  'session/list': 15_000,
  'session/new': 20_000,
  'session/load': 20_000,
  'session/fork': 20_000,
  'session/close': 5_000,
  'session/set_config_option': 15_000,
  authenticate: 120_000,
};

const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_AGENT_READ_BYTES = 10 * 1024 * 1024;

async function readAgentTextFile(
  rawPath: unknown,
  rawLine?: unknown,
  rawLimit?: unknown
): Promise<string> {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('Missing or invalid file path');
  }
  const resolved = path.resolve(rawPath);
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) {
    throw new Error('Target path is not a regular file');
  }
  if (stat.size > MAX_AGENT_READ_BYTES) {
    throw new Error(`File exceeds maximum read size of ${MAX_AGENT_READ_BYTES} bytes`);
  }
  const handle = await fs.open(resolved, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
  let text: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) {
      throw new Error('Target path is not a regular file');
    }
    if (opened.size > MAX_AGENT_READ_BYTES) {
      throw new Error(`File exceeds maximum read size of ${MAX_AGENT_READ_BYTES} bytes`);
    }
    const buf = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    text = buf.subarray(0, offset).toString('utf8');
  } finally {
    await handle.close();
  }

  const hasLine = typeof rawLine === 'number' && Number.isFinite(rawLine);
  const hasLimit = typeof rawLimit === 'number' && Number.isFinite(rawLimit);
  if (hasLine || hasLimit) {
    const lines = text.split(/\r?\n/);
    const startIdx = hasLine ? Math.max(0, Math.floor(rawLine) - 1) : 0;
    const endIdx = hasLimit ? startIdx + Math.max(0, Math.floor(rawLimit)) : undefined;
    return lines.slice(startIdx, endIdx).join('\n');
  }
  return text;
}

// realpath() alone cannot distinguish a missing leaf from a dangling symlink.
// Resolve the existing prefix and only append components confirmed missing.
async function resolveWritePath(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  try {
    if ((await fs.lstat(target)).isSymbolicLink()) {
      throw new Error('Refusing to write through a dangling symbolic link');
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const parent = path.dirname(target);
  if (parent === target) throw new Error('Cannot resolve filesystem root');
  return path.join(await resolveWritePath(parent), path.basename(target));
}

function insideConfig(target: string, root: string): boolean {
  // APFS commonly treats differently cased or Unicode-normalized spellings alike.
  const comparable = (p: string) => process.platform === 'darwin' ? p.normalize('NFC').toLowerCase() : p;
  const rel = path.relative(comparable(root), comparable(target));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

async function writableTarget(filePath: string): Promise<string> {
  if (!filePath) throw new Error('Missing file path');
  const requested = path.resolve(filePath);
  const config = path.join(os.homedir(), '.gemini', 'config');
  const [target, configRoot] = await Promise.all([resolveWritePath(requested), resolveWritePath(config)]);
  if (insideConfig(requested, config) || insideConfig(target, configRoot)) {
    throw new Error('The Antigravity desktop configuration is read-only');
  }
  return target;
}

export function stopChild(proc: ChildProcess | null): Promise<void> {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  const signalProc = (sig: NodeJS.Signals): boolean => {
    if (!proc.pid) return false;
    if (process.platform !== 'win32') {
      try {
        process.kill(-proc.pid, sig);
        return true;
      } catch {
        // Not a process group leader; fall back to direct child signaling
      }
    }
    try {
      return proc.kill(sig);
    } catch {
      return false;
    }
  };
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(deadline);
      proc.off('exit', done);
      proc.off('close', done);
      resolve();
    };
    const deadline = setTimeout(() => { signalProc('SIGKILL'); }, 2_000);
    deadline.unref?.();
    proc.once('exit', done);
    proc.once('close', done);
    if (!signalProc('SIGTERM')) done();
  });
}

interface PendingPermission {
  rpcId: string | number;
  sessionId: string;
  toolCall: Record<string, unknown>;
  options: Array<{ optionId: string; name: string; kind: string }>;
}

export class AcpBridge extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private loginProc: ChildProcess | null = null;
  private disposed = false;
  private shutdown: Promise<void> | null = null;
  private authenticationQueue = Promise.resolve();
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private pendingPermissions = new Map<string, PendingPermission>();
  // Single-process `agy acp` retains an in-memory conversation summary cache for
  // previously active/loaded sessions even after `agy conversations clean` removes
  // them from disk. Tombstone deleted IDs so `session/list` never resurrects them.
  private deletedSessionIds = new Set<string>();
  private initialized = false;
  private initializing: Promise<void> | null = null;
  private authGate: Promise<void> | null = null;
  public agentInfo: { name: string; version: string } | undefined;
  public authMethods: AuthMethodInfo[] = [];
  public lastError: string | undefined;

  public async ensureStarted(): Promise<void> {
    if (this.disposed) throw new Error('ACP bridge is closed');
    if (this.authGate) await this.authGate.catch(() => {});
    if (this.disposed) throw new Error('ACP bridge is closed');
    if (this.initializing) return this.initializing;
    if (this.proc && this.initialized) return;
    return this.restartWithEnv();
  }

  private restartWithEnv(extraEnv?: NodeJS.ProcessEnv): Promise<void> {
    const previous = this.initializing ?? Promise.resolve();
    const starting = previous.catch(() => {}).then(() => this.startInternal(extraEnv)).finally(() => {
      if (this.initializing === starting) this.initializing = null;
    });
    this.initializing = starting;
    return starting;
  }

  private async startInternal(extraEnv?: NodeJS.ProcessEnv): Promise<void> {
    await stopChild(this.detachProcess(new Error('ACP process replaced')));
    if (this.disposed) throw new Error('ACP bridge is closed');
    this.lastError = undefined;

    const proc = spawn('agy', buildAcpSpawnArgs(), {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...buildEnrichedEnv(), ...extraEnv },
    });

    this.proc = proc;
    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    let partial = '';
    let partialBytes = 0;
    let stderrTail = '';
    let streamFailed = false;
    let failed = false;

    const fail = (err: Error) => {
      if (failed) return;
      failed = true;
      if (this.proc === proc) this.proc = null;
      this.lastError = err.message;
      this.initialized = false;
      this.deletedSessionIds.clear();
      this.rejectAllPending(err);
      this.emit('status', { ready: false, sessionsInvalidated: true, error: err.message });
    };

    const failStream = (err: Error) => {
      if (this.proc !== proc || streamFailed) return;
      streamFailed = true;
      partial = '';
      fail(err);
      void stopChild(proc);
    };

    proc.stdout.on('data', (chunk: Buffer) => {
      if (this.proc !== proc || streamFailed) return;
      const parts = stdoutDecoder.write(chunk).split('\n');
      for (let i = 0; i < parts.length; i++) {
        partialBytes += Buffer.byteLength(parts[i]);
        if (partialBytes > MAX_FRAME_BYTES) {
          failStream(new Error('ACP output exceeded the frame size limit'));
          return;
        }
        partial += parts[i];
        if (i < parts.length - 1) {
          if (partial.trim()) this.handleLine(partial, proc);
          partial = '';
          partialBytes = 0;
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      if (this.proc !== proc || streamFailed) return;
      const marker = 'Language server exited with error';
      const text = stderrTail + stderrDecoder.write(chunk);
      stderrTail = text.slice(-(marker.length - 1));
      if (text.includes(marker)) {
        // Don't forward potentially sensitive raw diagnostics to the web UI.
        // Tear down and invalidate so the next ensureStarted() cleanly restarts agy acp.
        failStream(new Error(marker));
      }
    });

    proc.stdin.on('error', failStream);
    proc.on('error', (err) => {
      if (this.proc !== proc) return;
      fail(new Error(`Failed to run agy acp: ${err.message}`));
    });

    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return;
      fail(new Error(this.lastError ?? `agy acp exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`));
    });

    try {
      const initResult = await this.request<{
        agentInfo?: { name: string; version: string };
        authMethods?: AuthMethodInfo[];
      }>('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
        clientInfo: { name: 'antigravity-tui-gui', version: '0.1.0' },
      });
      if (this.proc !== proc) throw new Error('ACP process stopped during initialization');
      this.agentInfo = initResult?.agentInfo;
      this.authMethods = Array.isArray(initResult?.authMethods) ? initResult.authMethods : [];
      this.initialized = true;
      this.emit('status', { ready: true, agentInfo: this.agentInfo });
    } catch (err) {
      if (this.proc === proc) await stopChild(this.detachProcess(new Error('ACP initialization failed')));
      throw err;
    }
  }

  private detachProcess(reason: Error): ChildProcessWithoutNullStreams | null {
    const proc = this.proc;
    this.proc = null;
    this.initialized = false;
    this.agentInfo = undefined;
    this.authMethods = [];
    this.deletedSessionIds.clear();
    this.rejectAllPending(reason);
    return proc;
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      p.reject(err);
    }
    this.pending.clear();
    this.pendingPermissions.clear();
  }

  private sendRaw(payload: unknown): void {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error('ACP server process is not running');
    }
    this.proc.stdin.write(JSON.stringify(payload) + '\n');
  }

  public request<T = unknown>(method: string, params?: unknown, timeoutMs = CONTROL_TIMEOUT_MS[method]): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public notify(method: string, params?: unknown): void {
    this.sendRaw({ jsonrpc: '2.0', method, params });
  }

  private handleLine(line: string, proc: ChildProcessWithoutNullStreams): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    } catch {
      return;
    }

    // Response to one of our outgoing requests
    if (msg.id !== undefined && msg.method === undefined) {
      const id = Number(msg.id);
      const pending = this.pending.get(id);
      if (pending) {
        this.pending.delete(id);
        if (msg.error) {
          const errObj = msg.error as { message?: string; code?: number };
          pending.reject(new Error(errObj.message || `ACP error ${errObj.code ?? ''}`));
        } else {
          pending.resolve(msg.result);
        }
      }
      return;
    }

    // Incoming notification from agent
    if (msg.method === 'session/update' && msg.id === undefined) {
      this.emit('session_update', msg.params);
      return;
    }

    // Incoming request from agent (requires JSON-RPC response)
    if (msg.method && msg.id !== undefined) {
      void this.handleAgentRequest(proc, msg.id as string | number, String(msg.method), (msg.params ?? {}) as Record<string, unknown>);
    }
  }

  private async handleAgentRequest(
    proc: ChildProcessWithoutNullStreams,
    rpcId: string | number,
    method: string,
    params: Record<string, unknown>
  ): Promise<void> {
    const reply = (response: { result: unknown } | { error: { code: number; message: string } }) => {
      // An asynchronous filesystem operation may complete after this child was replaced.
      if (this.proc === proc && proc.stdin.writable) {
        this.sendRaw({ jsonrpc: '2.0', id: rpcId, ...response });
      }
    };
    if (method === 'session/request_permission') {
      const requestId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const entry: PendingPermission = {
        rpcId,
        sessionId: String(params.sessionId ?? ''),
        toolCall: (params.toolCall ?? {}) as Record<string, unknown>,
        options: Array.isArray(params.options)
          ? (params.options as PendingPermission['options']).filter(o =>
              o && typeof o.optionId === 'string' && typeof o.name === 'string' && typeof o.kind === 'string')
          : [],
      };
      if (entry.options.length === 0) {
        reply({ result: { outcome: { outcome: 'cancelled' } } });
        return;
      }
      this.pendingPermissions.set(requestId, entry);
      this.emit('permission_request', {
        requestId,
        sessionId: entry.sessionId,
        toolCall: entry.toolCall,
        options: entry.options,
      });
      return;
    }

    if (method === 'fs/read_text_file') {
      try {
        const content = await readAgentTextFile(params.path, params.line, params.limit);
        reply({ result: { content } });
      } catch (err) {
        reply({
          error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    if (method === 'fs/write_text_file') {
      try {
        if (typeof params.path !== 'string' || !params.path.trim()) {
          throw new Error('Missing or invalid file path');
        }
        if (typeof params.content !== 'string') {
          throw new Error('Missing or non-string file content');
        }
        const filePath = await writableTarget(params.path);
        const content = params.content;
        if (this.proc !== proc) return;
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, content, 'utf8');
        reply({ result: {} });
      } catch (err) {
        reply({
          error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    // Unknown server request — respond politely with method not found
    reply({
      error: { code: -32601, message: `Unsupported client method: ${method}` },
    });
  }

  public getPermissionSession(requestId: string) {
    return this.pendingPermissions.get(requestId)?.sessionId;
  }

  public getPermissionOption(requestId: string, optionId: string | null) {
    return this.pendingPermissions.get(requestId)?.options.find(option => option.optionId === optionId);
  }

  public resolvePermission(requestId: string, optionId: string | null): boolean {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry || (optionId !== null && !this.getPermissionOption(requestId, optionId))) return false;
    this.pendingPermissions.delete(requestId);

    const outcome = optionId !== null
      ? { outcome: 'selected', optionId }
      : { outcome: 'cancelled' };

    this.sendRaw({
      jsonrpc: '2.0',
      id: entry.rpcId,
      result: { outcome },
    });
    return true;
  }

  public cancelAllPermissions(): void {
    for (const [reqId] of this.pendingPermissions) {
      this.resolvePermission(reqId, null);
    }
  }

  public cancelPermissionsForSession(sessionId: string): void {
    const canReply = Boolean(this.proc?.stdin.writable);
    for (const [requestId, permission] of Array.from(this.pendingPermissions.entries())) {
      if (permission.sessionId !== sessionId) continue;
      if (canReply) {
        if (this.resolvePermission(requestId, null)) {
          this.emit('permission_cancelled', { requestId, sessionId });
        }
      } else {
        this.pendingPermissions.delete(requestId);
        this.emit('permission_cancelled', { requestId, sessionId });
      }
    }
  }

  private clearPermissionsForSession(sessionId: string): void {
    for (const [requestId, permission] of Array.from(this.pendingPermissions.entries())) {
      if (permission.sessionId !== sessionId) continue;
      this.pendingPermissions.delete(requestId);
      this.emit('permission_cancelled', { requestId, sessionId });
    }
  }

  public async newSession(cwd: string): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    const session = await this.request<{ sessionId: string; configOptions?: ConfigOption[] }>('session/new', {
      cwd,
      mcpServers: [],
    });
    if (!session.sessionId) return session;
    return this.selectInitialMode(session.sessionId, session);
  }

  private async selectInitialMode(sessionId: string, session: { configOptions?: ConfigOption[] }): Promise<Record<string, unknown>> {
    const mode = session.configOptions?.find(option => option.id === 'mode');
    if (mode?.currentValue === NEW_SESSION_MODE) return session;
    if (mode && !mode.options?.some(choice => choice.value === NEW_SESSION_MODE)) {
      return { ...session, modeWarning: 'Auto is not available for this session.' };
    }
    // Finish configuring the agent before the GUI can submit its first prompt.
    try {
      const { configOptions } = await this.setConfigOption(sessionId, 'mode', NEW_SESSION_MODE);
      if (Array.isArray(configOptions) && configOptions.some(option => option.id === 'mode' && option.currentValue === NEW_SESSION_MODE)) {
        return { ...session, configOptions };
      }
      return { ...session, configOptions: configOptions ?? session.configOptions, modeWarning: 'The agent did not confirm Auto mode.' };
    } catch (error) {
      return { ...session, modeWarning: `Could not select Auto: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  public markSessionDeleted(sessionId: string): void {
    const id = sessionId.trim();
    if (id) this.deletedSessionIds.add(id);
  }

  public unmarkSessionDeleted(sessionId: string): void {
    const id = sessionId.trim();
    if (id) this.deletedSessionIds.delete(id);
  }

  public isSessionDeleted(sessionId: string): boolean {
    return this.deletedSessionIds.has(sessionId.trim());
  }

  public async closeSession(sessionId: string): Promise<void> {
    const id = sessionId.trim();
    if (!id) return;
    try {
      await this.ensureStarted();
      await this.request('session/close', { sessionId: id });
    } catch {
      // Best-effort: older ACP builds or unloaded sessions may ignore or reject close.
    }
  }

  public async listSessions(cwd?: string): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    const sessions: unknown[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.request('session/list', { cwd, cursor }) as {
        sessions?: unknown[]; nextCursor?: string | null;
      };
      for (const session of page.sessions ?? []) {
        const sid =
          session && typeof session === 'object' && typeof (session as { sessionId?: unknown }).sessionId === 'string'
            ? (session as { sessionId: string }).sessionId
            : '';
        if (sid && this.deletedSessionIds.has(sid)) continue;
        sessions.push(session);
      }
      cursor = page.nextCursor ?? undefined;
      if (cursor && cursors.has(cursor)) throw new Error('Repeated cursor in session history');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { sessions };
  }

  public async loadSession(sessionId: string, cwd: string, useStartupMode = false): Promise<Record<string, unknown>> {
    if (this.deletedSessionIds.has(sessionId.trim())) {
      throw new Error('Session has been deleted');
    }
    await this.ensureStarted();
    const session = await this.request<{ configOptions?: ConfigOption[] }>('session/load', {
      sessionId,
      cwd,
      mcpServers: [],
    });
    // ACP starts a restored worker in Default even when the previous worker used Auto.
    if (useStartupMode && session.configOptions?.some(o => o.id === 'mode' && o.currentValue === 'default')) {
      return this.selectInitialMode(sessionId, session);
    }
    return session;
  }

  public async forkSession(sessionId: string, cwd: string): Promise<Record<string, unknown>> {
    if (this.deletedSessionIds.has(sessionId.trim())) {
      throw new Error('Session has been deleted');
    }
    await this.ensureStarted();
    return (await this.request('session/fork', {
      sessionId,
      cwd,
      mcpServers: [],
    })) as Record<string, unknown>;
  }

  public async setConfigOption(
    sessionId: string,
    configId: string,
    value: string
  ): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    return (await this.request('session/set_config_option', {
      sessionId,
      configId,
      value,
    })) as Record<string, unknown>;
  }

  /**
   * Quietly retry promoting a session that started with degraded configOptions
   * (e.g. transient loadCodeAssist network EOF on startup) back to Auto mode.
   * Never throws into the UI; returns ok:true only when ACP confirms Auto.
   */
  public async recoverAutoMode(sessionId: string): Promise<{ ok: boolean; configOptions?: ConfigOption[] }> {
    if (!sessionId) return { ok: false };
    try {
      const result = await this.setConfigOption(sessionId, 'mode', NEW_SESSION_MODE);
      const configOptions = Array.isArray(result.configOptions)
        ? (result.configOptions as ConfigOption[])
        : undefined;
      const confirmed = Boolean(
        configOptions?.some((option) => option.id === 'mode' && option.currentValue === NEW_SESSION_MODE)
      );
      return confirmed ? { ok: true, configOptions } : { ok: false, configOptions };
    } catch {
      return { ok: false };
    }
  }

  public async sendPrompt(
    sessionId: string,
    promptBlocks: Array<Record<string, unknown>>
  ): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    try {
      return (await this.request('session/prompt', {
        sessionId,
        prompt: promptBlocks,
      })) as Record<string, unknown>;
    } finally {
      this.clearPermissionsForSession(sessionId);
    }
  }

  public cancelTurn(sessionId: string): void {
    this.cancelPermissionsForSession(sessionId);
    if (!this.proc || !this.initialized || !this.proc.stdin.writable) return;
    try {
      this.notify('session/cancel', { sessionId });
    } catch {
      // Best-effort cancel if stdin closed concurrently
    }
  }

  /**
   * Read-only authentication status probe. Never signs out or alters stored credentials.
   */
  public async checkAuthStatus(): Promise<AuthStatusResponse> {
    try {
      await this.ensureStarted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cliMissing = msg.includes('ENOENT');
      return {
        ok: true,
        authenticated: false,
        cliMissing,
        agentInfo: this.agentInfo,
        authMethods: this.authMethods,
        reason: msg,
      };
    }

    try {
      await this.request('session/list', {});
      return {
        ok: true,
        authenticated: true,
        agentInfo: this.agentInfo,
        authMethods: this.authMethods,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: true,
        authenticated: false,
        agentInfo: this.agentInfo,
        authMethods: this.authMethods,
        reason: msg,
      };
    }
  }

  /**
   * Invoke official ACP `authenticate` flow (or `agy acp --login` fallback for OAuth).
   * Never signs out existing sessions.
   */
  public authenticate(methodId: string, apiKey?: string): Promise<AuthStatusResponse> {
    const login = this.authenticationQueue.then(() => this.authenticateOne(methodId, apiKey));
    this.authenticationQueue = login.then(() => {}, () => {});
    return login;
  }

  private async authenticateOne(methodId: string, apiKey?: string): Promise<AuthStatusResponse> {
    if (this.disposed) throw new Error('ACP bridge is closed');
    if (methodId === 'gemini-api-key') {
      const key = apiKey?.trim();
      if (!key) throw new Error('A Gemini API key is required');
      let releaseAuthGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseAuthGate = resolve;
      });
      this.authGate = gate;
      let authenticated = false;
      try {
        await this.restartWithEnv({ GEMINI_API_KEY: key });
        await this.request('authenticate', { methodId });
        let status: AuthStatusResponse;
        try {
          await this.request('session/list', {});
          status = {
            ok: true,
            authenticated: true,
            agentInfo: this.agentInfo,
            authMethods: this.authMethods,
          };
        } catch (probeErr) {
          status = {
            ok: true,
            authenticated: false,
            agentInfo: this.agentInfo,
            authMethods: this.authMethods,
            reason: probeErr instanceof Error ? probeErr.message : String(probeErr),
          };
        }
        authenticated = status.authenticated;
        if (status.reason) status.reason = status.reason.replaceAll(key, '[redacted]');
        return status;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(message.replaceAll(key, '[redacted]'));
      } finally {
        try {
          if (!authenticated && !this.disposed) {
            // spawn omits undefined environment entries, including any inherited key.
            await this.restartWithEnv({ GEMINI_API_KEY: undefined }).catch(() => {});
          }
        } finally {
          if (this.authGate === gate) this.authGate = null;
          releaseAuthGate();
        }
      }
    }

    await this.ensureStarted();
    try {
      await this.request('authenticate', { methodId });
      return this.checkAuthStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Fallback to official `agy acp --login` interactive OAuth if ACP authenticate returns unsupported
      if (methodId === 'oauth-personal' && /not found|unsupported|not implemented/i.test(msg)) {
        if (this.disposed) throw new Error('ACP bridge is closed');
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
          throw new Error('An interactive terminal is required. Run agy acp --login in Terminal, then re-check sign-in.');
        }
        const loginProc = spawn('agy', ['acp', '--login'], { stdio: 'inherit', env: buildEnrichedEnv() });
        this.loginProc = loginProc;
        try {
          await new Promise<void>((resolve, reject) => {
            loginProc.once('error', reject);
            loginProc.once('exit', (code) => {
              if (code === 0) resolve();
              else reject(new Error(`agy acp --login exited with code ${code ?? 'unknown'}`));
            });
          });
        } finally {
          if (this.loginProc === loginProc) this.loginProc = null;
        }
        await this.restartWithEnv();
        return this.checkAuthStatus();
      }
      throw err;
    }
  }

  public dispose(): void {
    void this.disposeAsync();
  }

  public disposeAsync(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.disposed = true;
    if (this.proc?.stdin.writable) this.cancelAllPermissions();
    const proc = this.detachProcess(new Error('ACP bridge is closed'));
    const loginProc = this.loginProc;
    this.loginProc = null;
    this.shutdown = Promise.all([
      stopChild(proc), stopChild(loginProc), this.initializing?.catch(() => {}),
    ]).then(() => {});
    return this.shutdown;
  }
}
