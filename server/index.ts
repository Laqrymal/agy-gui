import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { AcpBridge } from './acp-bridge.js';
import { SwarmWatchManager, readSwarmSnapshot } from './swarm-api.js';
import {
  applyGitStash,
  captureWorktreeSnapshot,
  checkoutGitBranch,
  commitGitChanges,
  createGitBranch,
  diffWorktreeSnapshots,
  discardGitFile,
  dropGitStash,
  getGitCommitDiff,
  getGitLog,
  getGitStatus,
  listGitBranches,
  listGitStashes,
  pushGitStash,
  restoreWorktreeSnapshot,
  stageGitFiles,
  unstageGitFiles,
} from './git-api.js';
import {
  WorkspaceFileScope,
  WorkspaceAccessError,
  WorkspaceImageError,
  assertPermittedWorkspaceRoot,
  cleanupDeletedSessionMetadata,
  cleanupStandaloneWorkspaceDir,
  createAgyUsageService,
  createStandaloneWorkspaceDir,
  deleteSavedConversation,
  getAgySettings,
  getGitDiff,
  getStandaloneRoot,
  isStandaloneCwd,
  listWorkspaceFiles,
  pickFolderMacOS,
  pruneEmptyStandaloneDirs,
  readWorkspaceFile,
  readWorkspaceImage,
  readLastUsedSessions,
  readSessionTitles,
  rememberSession,
  saveAgySettings,
  saveSessionTitle,
  validateWorkspaceDir,
} from './workspace-api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = fs.existsSync(path.join(path.resolve(__dirname, '..'), 'package.json'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '../..');

// Strict allowlist for locally installed Maple Mono Normal weights (enables @font-face in Safari/WebKit/Electron)
const LOCAL_FONT_MAP: Record<string, string> = {
  'maple-normal-regular.ttf': 'MapleMonoNormal-Regular.ttf',
  'maple-normal-medium.ttf': 'MapleMonoNormal-Medium.ttf',
  'maple-normal-semibold.ttf': 'MapleMonoNormal-SemiBold.ttf',
  'maple-normal-bold.ttf': 'MapleMonoNormal-Bold.ttf',
  'maple-normal-italic.ttf': 'MapleMonoNormal-Italic.ttf',
};

export interface StartServerOptions {
  port?: number;
  authToken?: string;
  distDir?: string;
  defaultCwd?: string;
  pickFolder?: () => Promise<string | null>;
}

export interface RunningAgyServer {
  port: number;
  url: string;
  stop: () => Promise<void>;
}

function decodeCwd(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function startAgyServer(
  options: StartServerOptions = {}
): Promise<RunningAgyServer> {
  const distDir = options.distDir || path.join(PROJECT_ROOT, 'dist');
  const defaultCwd = options.defaultCwd || process.env.AGY_GUI_CWD || os.homedir();
  const standaloneRoot = getStandaloneRoot();
  const desiredPort = options.port ?? Number(process.env.PORT || 4321);
  const pickFolderImpl = options.pickFolder || pickFolderMacOS;

  const app = express();
  const server = http.createServer(app);
  const fileScope = new WorkspaceFileScope(defaultCwd);
  const expectedToken = options.authToken === undefined ? null : Buffer.from(options.authToken);
  const authMethods = new Set(['oauth-personal', 'oauth-business', 'gemini-api-key', 'agent-platform']);

  function accessStatus(req: http.IncomingMessage, protectedRoute: boolean): number {
    const address = server.address();
    if (!address || typeof address === 'string') return 403;
    const hosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
    if (!hosts.includes(req.headers.host ?? '')) return 403;
    const allowedOrigins = hosts.map((host) => `http://${host}`);
    if (!expectedToken) allowedOrigins.push('http://localhost:5173', 'http://127.0.0.1:5173');
    if (req.headers.origin !== undefined && !allowedOrigins.includes(req.headers.origin)) return 403;
    if (expectedToken && protectedRoute) {
      if (expectedToken.length === 0) return 401;
      const cookie = req.headers.cookie?.split(';').map((part) => part.trim())
        .find((part) => part.startsWith('agy_session='));
      const supplied = Buffer.from(cookie?.slice('agy_session='.length) ?? '');
      if (supplied.length === 0 || supplied.length !== expectedToken.length || !timingSafeEqual(supplied, expectedToken)) {
        return 401;
      }
    }
    return 200;
  }

  app.use((req, res, next) => {
    const status = accessStatus(req, false);
    if (status !== 200) { res.sendStatus(status); return; }
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' http: https: data: blob:", "font-src 'self' https://fonts.gstatic.com data:",
      "connect-src 'self' ws://127.0.0.1:* ws://localhost:*", "frame-ancestors 'none'",
      "base-uri 'none'", "object-src 'none'",
    ].join('; '));
    next();
  });
  app.use('/api', (req, res, next) => {
    const status = accessStatus(req, true);
    if (status !== 200) { res.sendStatus(status); return; }
    next();
  }, express.json({ limit: '25mb' }));

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: ({ req }, done) => {
      const status = accessStatus(req, true);
      done(status === 200, status);
    },
  });
  const QUOTA_PASSIVE_FRESH_MS = 20_000;
  const QUOTA_POLL_INTERVAL_MS = 60_000;
  const QUOTA_POST_TURN_DELAY_MS = 600;
  const acp = new AcpBridge();
  const swarmWatcher = new SwarmWatchManager();
  const usage = createAgyUsageService({
    defaultFreshMs: QUOTA_PASSIVE_FRESH_MS,
    onUpdate: (quota) => {
      broadcast({ type: 'quota_updated', quota });
    },
    onRefreshingChange: (refreshing) => {
      broadcast({ type: 'quota_refreshing', refreshing });
    },
  });
  let postTurnQuotaTimer: ReturnType<typeof setTimeout> | null = null;
  const schedulePostTurnQuotaRefresh = () => {
    if (postTurnQuotaTimer) clearTimeout(postTurnQuotaTimer);
    postTurnQuotaTimer = setTimeout(() => {
      postTurnQuotaTimer = null;
      if (wss.clients.size > 0) {
        usage.refreshInBackground({ force: true });
      }
    }, QUOTA_POST_TURN_DELAY_MS);
    postTurnQuotaTimer.unref?.();
  };
  const quotaPollTimer = setInterval(() => {
    if (wss.clients.size > 0) {
      usage.refreshInBackground({ freshMs: QUOTA_POLL_INTERVAL_MS - 10_000 });
    }
  }, QUOTA_POLL_INTERVAL_MS);
  quotaPollTimer.unref?.();

  // REST Health & Auth Endpoints (strictly read-only status check; never logs out)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, defaultCwd });
  });

  app.get('/api/auth/status', async (_req, res) => {
    try {
      const status = await acp.checkAuthStatus();
      res.json(status);
    } catch (err) {
      res.status(500).json({
        ok: false,
        authenticated: false,
        authMethods: [],
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const methodId = req.body?.methodId;
      if (typeof methodId !== 'string' || !authMethods.has(methodId)) {
        res.status(400).json({ ok: false, reason: 'Unknown or missing sign-in method' });
        return;
      }
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
      const status = await acp.authenticate(methodId, apiKey);
      res.status(status.authenticated ? 200 : 401).json(status);
    } catch (err) {
      res.status(500).json({
        ok: false,
        authenticated: false,
        authMethods: acp.authMethods,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // REST Workspace Helpers
  app.get('/api/workspace/image', async (req, res) => {
    try {
      const image = await readWorkspaceImage(String(req.query.path || ''), String(req.query.cwd || defaultCwd), fileScope);
      res.set({
        'Content-Type': image.mimeType, 'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        'Content-Disposition': 'attachment',
      }).send(image.bytes);
    } catch (err) {
      const status = err instanceof WorkspaceAccessError ? 403 : err instanceof WorkspaceImageError ? err.status : 404;
      res.sendStatus(status);
    }
  });

  app.get('/api/workspace/files', async (req, res) => {
    try {
      const cwd = String(req.query.cwd || defaultCwd);
      const q = String(req.query.q || '');
      const files = await listWorkspaceFiles(await fileScope.resolve(cwd), q);
      res.json({ files });
    } catch (err) {
      res.status(err instanceof WorkspaceAccessError ? 403 : 500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/workspace/read', async (req, res) => {
    try {
      const filePath = String(req.body?.path || '');
      if (!filePath) {
        res.status(400).json({ error: 'Missing path' });
        return;
      }
      const data = await readWorkspaceFile(filePath, fileScope);
      res.json(data);
    } catch (err) {
      res.status(err instanceof WorkspaceAccessError ? 403 : 500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/workspace/diff', async (req, res) => {
    try {
      const cwd = String(req.query.cwd || defaultCwd);
      const diff = await getGitDiff(await fileScope.resolve(cwd), fileScope);
      res.json(diff);
    } catch (err) {
      res.status(err instanceof WorkspaceAccessError ? 403 : 500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Full Git Workbench REST API (strictly scoped to approved workspaces)
  const gitErrorStatus = (err: unknown) => (err instanceof WorkspaceAccessError ? 403 : 400);

  app.get('/api/git/status', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.query.cwd || defaultCwd));
      const includeUntracked = req.query.untracked !== '0';
      res.json(await getGitStatus(cwd, fileScope, includeUntracked));
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ isGitRepo: false, staged: [], unstaged: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/stage', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string') : undefined;
      await stageGitFiles(cwd, paths, req.body?.all === true, fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/unstage', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string') : undefined;
      await unstageGitFiles(cwd, paths, req.body?.all === true, fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/discard', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      const relPath = String(req.body?.path || '');
      await discardGitFile(cwd, relPath, fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/commit', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      const message = String(req.body?.message || '');
      const result = await commitGitChanges(cwd, message, {
        stageAll: req.body?.stageAll === true,
        amend: req.body?.amend === true,
      }, fileScope);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/git/branches', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.query.cwd || defaultCwd));
      res.json(await listGitBranches(cwd, fileScope));
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ isGitRepo: false, branches: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/checkout', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      await checkoutGitBranch(cwd, String(req.body?.branch || ''), fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/branch/create', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      await createGitBranch(cwd, String(req.body?.branch || ''), fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/git/log', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.query.cwd || defaultCwd));
      const limit = Number(req.query.limit || 25);
      res.json(await getGitLog(cwd, Number.isFinite(limit) ? limit : 25, fileScope));
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ isGitRepo: false, commits: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/git/commit/:sha', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.query.cwd || defaultCwd));
      res.json(await getGitCommitDiff(cwd, String(req.params.sha || ''), fileScope));
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ sha: '', files: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/git/stashes', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.query.cwd || defaultCwd));
      res.json(await listGitStashes(cwd, fileScope));
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ isGitRepo: false, stashes: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/stash/push', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      await pushGitStash(cwd, typeof req.body?.message === 'string' ? req.body.message : undefined, req.body?.includeUntracked !== false, fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/stash/apply', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      await applyGitStash(cwd, Number(req.body?.index ?? 0), req.body?.pop === true, fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/stash/drop', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      await dropGitStash(cwd, Number(req.body?.index ?? 0), fileScope);
      res.json({ ok: true });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/git/restore-snapshot', async (req, res) => {
    try {
      const cwd = await fileScope.resolve(String(req.body?.cwd || defaultCwd));
      const beforeTree = String(req.body?.beforeTree || '');
      const afterTree = typeof req.body?.afterTree === 'string' ? req.body.afterTree : undefined;
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string') : undefined;
      const result = await restoreWorktreeSnapshot(cwd, beforeTree, afterTree, paths, fileScope);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(gitErrorStatus(err)).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post(['/api/workspace/pick-folder', '/api/workspace/pick'], async (_req, res) => {
    try {
      const picked = await pickFolderImpl();
      if (picked) await fileScope.approve(picked);
      res.json({ path: picked });
    } catch (err) {
      res.status(err instanceof WorkspaceAccessError ? 403 : 500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/workspace/validate', async (req, res) => {
    try {
      const rawPath = String(req.body?.path || '');
      const result = await validateWorkspaceDir(rawPath);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/agy/usage', async (req, res) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await usage.read({
        force,
        staleWhileRevalidate: !force,
        freshMs: QUOTA_PASSIVE_FRESH_MS,
      });
      res.status(data.ok ? 200 : 500).json(data);
    } catch (err) {
      res.status(500).json({
        ok: false,
        groups: [],
        fetchedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/fonts/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!Object.hasOwn(LOCAL_FONT_MAP, id)) {
      res.status(404).end();
      return;
    }
    const fullPath = path.join(os.homedir(), 'Library', 'Fonts', LOCAL_FONT_MAP[id]);
    if (!fs.existsSync(fullPath)) {
      res.status(204).setHeader('Cache-Control', 'public, max-age=3600').end();
      return;
    }
    res.setHeader('Content-Type', 'font/ttf');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(fullPath);
  });

  app.get('/api/swarm/:sessionId', async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || '').trim();
      const swarm = await readSwarmSnapshot(sessionId);
      res.json({ ok: true, swarm });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/agy/settings', async (_req, res) => {
    try {
      const settings = await getAgySettings();
      res.json({ ok: true, settings });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/agy/settings', async (req, res) => {
    try {
      const patch = req.body && typeof req.body === 'object' ? req.body : {};
      const settings = await saveAgySettings(patch);
      res.json({ ok: true, settings });
    } catch (err) {
      res.status(err instanceof WorkspaceAccessError ? 403 : 500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Unknown /api/* endpoints always return JSON 404 rather than falling through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Not found' });
  });

  // Serve built frontend when dist/ exists
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  function broadcast(event: Record<string, unknown>): void {
    const payload = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  const sessionCwds = new Map<string, string>();
  const sessionPromptQueues = new Map<string, Promise<void>>();

  acp.on('status', (status) => {
    if (status && (status as { sessionsInvalidated?: boolean }).sessionsInvalidated) {
      sessionCwds.clear();
    }
    broadcast({ type: 'acp_status', ...status });
  });

  acp.on('session_update', (params) => {
    broadcast({ type: 'session_update', params });
  });

  acp.on('permission_request', (req) => {
    broadcast({ type: 'permission_request', ...req });
  });

  acp.on('permission_cancelled', ({ requestId, sessionId }) => {
    broadcast({ type: 'permission_resolved', sessionId, requestId, optionId: null, cancelled: true });
  });

  function sendTo(ws: WebSocket, event: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }

  function runSerializedPrompt(sessionId: string, fn: () => Promise<void>): Promise<void> {
    const prev = sessionPromptQueues.get(sessionId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.then(() => {}, () => {});
    sessionPromptQueues.set(sessionId, tail);
    void tail.finally(() => {
      if (sessionPromptQueues.get(sessionId) === tail) {
        sessionPromptQueues.delete(sessionId);
      }
    });
    return next;
  }

  wss.on('connection', (ws) => {
    let unwatchSwarm: (() => void) | null = null;
    let watchedSwarmSessionId: string | null = null;

    const setSwarmWatch = (sessionId: string | null) => {
      const nextId = sessionId && sessionId.trim() ? sessionId.trim() : null;
      if (nextId === watchedSwarmSessionId) return;
      if (unwatchSwarm) {
        unwatchSwarm();
        unwatchSwarm = null;
      }
      watchedSwarmSessionId = nextId;
      if (!nextId) {
        sendTo(ws, { type: 'swarm_state', sessionId: null, swarm: null });
        return;
      }
      unwatchSwarm = swarmWatcher.subscribe(nextId, (swarm) => {
        if (watchedSwarmSessionId !== nextId) return;
        sendTo(ws, { type: 'swarm_state', sessionId: nextId, swarm });
      });
    };

    ws.on('close', () => {
      if (unwatchSwarm) {
        unwatchSwarm();
        unwatchSwarm = null;
      }
      watchedSwarmSessionId = null;
    });

    sendTo(ws, {
      type: 'hello',
      defaultCwd,
      standaloneRoot,
      agentInfo: acp.agentInfo,
      acpError: acp.lastError,
    });
    const cachedQuota = usage.peek();
    if (cachedQuota) {
      sendTo(ws, { type: 'quota_updated', quota: cachedQuota });
    }
    if (usage.isRefreshing()) {
      sendTo(ws, { type: 'quota_refreshing', refreshing: true });
    }
    usage.refreshInBackground({ freshMs: QUOTA_PASSIVE_FRESH_MS });

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(raw.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed;
      } catch {
        return;
      }

      const type = String(msg.type || '');
      const clientReqId = msg.reqId;

      try {
        if (type === 'watch_swarm') {
          const targetId = typeof msg.sessionId === 'string' && msg.sessionId.trim() ? msg.sessionId.trim() : null;
          setSwarmWatch(targetId);
          return;
        }

        if (type === 'init_acp') {
          await acp.ensureStarted();
          sendTo(ws, {
            type: 'acp_status',
            ready: true,
            agentInfo: acp.agentInfo,
            reqId: clientReqId,
          });
          return;
        }

        if (type === 'session_new') {
          const standalone = msg.standalone === true;
          const cwd = standalone
            ? await createStandaloneWorkspaceDir(standaloneRoot)
            : String(msg.cwd || defaultCwd);
          await assertPermittedWorkspaceRoot(cwd, standaloneRoot);
          const result = await acp.newSession(cwd);
          await fileScope.approve(cwd);
          if (typeof result?.sessionId === 'string') sessionCwds.set(result.sessionId, cwd);
          sendTo(ws, { type: 'session_created', cwd, standalone: standalone || isStandaloneCwd(cwd, standaloneRoot), result, reqId: clientReqId });
          return;
        }

        if (type === 'session_list') {
          const cwd = msg.cwd ? String(msg.cwd) : undefined;
          const [result, lastUsedSessions, sessionTitles] = await Promise.all([
            acp.listSessions(cwd),
            readLastUsedSessions().catch((): Record<string, string> => ({})),
            readSessionTitles().catch((): Record<string, string> => ({})),
          ]);
          const summaries = (result.sessions ?? []) as Array<{ sessionId: string; cwd: string; title: string; updatedAt: string }>;
          const sessions = summaries.map((s) => {
            const custom = sessionTitles[s.sessionId];
            const fallback = typeof s.title === 'string' && s.title.trim() ? s.title : 'Untitled session';
            const decodedCwd = decodeCwd(s.cwd || '');
            if (s.sessionId && decodedCwd && !acp.isSessionDeleted(s.sessionId)) {
              sessionCwds.set(s.sessionId, decodedCwd);
            }
            return {
              ...s,
              cwd: decodedCwd,
              title: custom || fallback,
            };
          });
          if (!cwd) {
            void pruneEmptyStandaloneDirs(
              [...sessionCwds.values(), ...sessions.map((s) => s.cwd)],
              standaloneRoot
            ).catch(() => {});
          }
          sendTo(ws, { type: 'session_list', sessions, lastUsedSessions, sessionTitles, reqId: clientReqId });
          return;
        }

        if (type === 'rename_session') {
          const sessionId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
          const rawTitle = typeof msg.title === 'string' ? msg.title : '';
          const title = await saveSessionTitle(sessionId, rawTitle);
          broadcast({ type: 'session_renamed', sessionId, title, reqId: clientReqId });
          return;
        }

        if (type === 'delete_session') {
          const sessionId = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
          if (!sessionId) throw new Error('Missing session ID');
          let sessionCwd = sessionCwds.get(sessionId) || '';
          if (!sessionCwd) {
            try {
              const listed = await acp.listSessions();
              const summaries = (listed.sessions ?? []) as Array<{ sessionId?: string; cwd?: string }>;
              const match = summaries.find((s) => s && s.sessionId === sessionId);
              if (match && typeof match.cwd === 'string' && match.cwd.trim()) {
                sessionCwd = decodeCwd(match.cwd);
              }
            } catch {
              // Best-effort lookup; never fall back to client-supplied msg.cwd
            }
          }
          acp.markSessionDeleted(sessionId);
          try {
            acp.cancelTurn(sessionId);
            await acp.closeSession(sessionId);
            await deleteSavedConversation(sessionId);
          } catch (err) {
            acp.unmarkSessionDeleted(sessionId);
            throw err;
          }
          await cleanupDeletedSessionMetadata(sessionId).catch(() => {});
          sessionCwds.delete(sessionId);
          if (sessionCwd && isStandaloneCwd(sessionCwd, standaloneRoot)) {
            await cleanupStandaloneWorkspaceDir(sessionCwd, standaloneRoot).catch(() => {});
          }
          broadcast({ type: 'session_deleted', sessionId, reqId: clientReqId });
          return;
        }

        if (type === 'remember_session') {
          if (typeof msg.cwd === 'string' && typeof msg.sessionId === 'string' && !acp.isSessionDeleted(msg.sessionId)) {
            await rememberSession(msg.cwd, msg.sessionId);
          }
          return;
        }

        if (type === 'session_load') {
          const sessionId = String(msg.sessionId || '');
          const cwd = String(msg.cwd || defaultCwd);
          await assertPermittedWorkspaceRoot(cwd, standaloneRoot);
          const result = await acp.loadSession(sessionId, cwd, msg.useStartupMode === true);
          await fileScope.approve(cwd);
          if (sessionId) sessionCwds.set(sessionId, cwd);
          sendTo(ws, { type: 'session_loaded', sessionId, cwd, result, reqId: clientReqId });
          return;
        }

        if (type === 'session_fork') {
          const sessionId = String(msg.sessionId || '');
          const requestedCwd = String(msg.cwd || defaultCwd);
          await assertPermittedWorkspaceRoot(requestedCwd, standaloneRoot);
          const standalone = isStandaloneCwd(requestedCwd, standaloneRoot);
          const cwd = standalone
            ? await createStandaloneWorkspaceDir(standaloneRoot)
            : requestedCwd;
          const result = await acp.forkSession(sessionId, cwd);
          await fileScope.approve(cwd);
          if (typeof result?.sessionId === 'string') sessionCwds.set(result.sessionId, cwd);
          sendTo(ws, { type: 'session_created', cwd, standalone, result, forked: true, reqId: clientReqId });
          return;
        }

        if (type === 'set_config') {
          const sessionId = String(msg.sessionId || '');
          const configId = String(msg.configId || '');
          const value = String(msg.value || '');
          const result = await acp.setConfigOption(sessionId, configId, value);
          broadcast({ type: 'config_updated', sessionId, result, reqId: clientReqId });
          return;
        }

        if (type === 'recover_auto_mode') {
          const sessionId = String(msg.sessionId || '');
          const recovery = await acp.recoverAutoMode(sessionId);
          broadcast({
            type: 'auto_mode_recovery',
            sessionId,
            ok: recovery.ok,
            result: recovery.configOptions ? { configOptions: recovery.configOptions } : {},
            reqId: clientReqId,
          });
          return;
        }

        if (type === 'prompt') {
          const sessionId = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : '';
          if (!sessionId) throw new Error('Missing session ID');
          if (!Array.isArray(msg.prompt) || msg.prompt.length === 0) {
            throw new Error('Invalid prompt payload');
          }
          const promptBlocks = msg.prompt as Array<Record<string, unknown>>;
          const promptCwd = typeof msg.cwd === 'string' && msg.cwd ? msg.cwd : sessionCwds.get(sessionId);
          const shouldCaptureDiff = msg.captureDiff === true && Boolean(promptCwd);
          const includeUntracked = msg.includeUntracked !== false;

          await runSerializedPrompt(sessionId, async () => {
            if (acp.isSessionDeleted(sessionId)) {
              throw new Error('Session has been deleted');
            }
            let resolvedCwd: string | null = null;
            let beforeSnapshot = null;
            if (shouldCaptureDiff && promptCwd) {
              try {
                resolvedCwd = await fileScope.resolve(promptCwd);
                beforeSnapshot = await captureWorktreeSnapshot(resolvedCwd, includeUntracked, fileScope);
              } catch {
                beforeSnapshot = null;
              }
            }

            broadcast({ type: 'turn_started', sessionId, reqId: clientReqId });
            const result = await acp.sendPrompt(sessionId, promptBlocks);

            let turnDiff = null;
            if (beforeSnapshot && resolvedCwd) {
              const afterSnapshot = await captureWorktreeSnapshot(resolvedCwd, includeUntracked, fileScope);
              if (afterSnapshot) {
                turnDiff = await diffWorktreeSnapshots(beforeSnapshot, afterSnapshot).catch(() => null);
              }
            }

            broadcast({
              type: 'turn_finished',
              sessionId,
              result,
              turnDiff,
              cwd: resolvedCwd || promptCwd,
              reqId: clientReqId,
            });
            schedulePostTurnQuotaRefresh();
          });
          return;
        }

        if (type === 'cancel') {
          const sessionId = String(msg.sessionId || '');
          acp.cancelTurn(sessionId);
          broadcast({ type: 'turn_cancelled', sessionId, reqId: clientReqId });
          return;
        }

        if (type === 'permission_response') {
          const requestId = String(msg.requestId || '');
          if (msg.optionId !== null && typeof msg.optionId !== 'string') throw new Error('Invalid permission option');
          const optionId = msg.optionId;
          const sessionId = acp.getPermissionSession(requestId);
          const option = optionId === null ? undefined : acp.getPermissionOption(requestId, optionId);
          if (!acp.resolvePermission(requestId, optionId)) throw new Error('Unknown permission request or option');
          broadcast({ type: 'permission_resolved', sessionId, requestId, optionId, kind: option?.kind, name: option?.name, cancelled: optionId === null });
          return;
        }
      } catch (err) {
        const errorEvent = {
          type: 'error',
          action: type,
          sessionId: msg.sessionId,
          reqId: clientReqId,
          message: err instanceof Error ? err.message : String(err),
        };
        if (type === 'prompt' || type === 'cancel') {
          broadcast(errorEvent);
        } else {
          sendTo(ws, errorEvent);
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(desiredPort, '127.0.0.1');
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : desiredPort;
  const url = `http://127.0.0.1:${actualPort}`;

  const stop = async () => {
    clearInterval(quotaPollTimer);
    if (postTurnQuotaTimer) {
      clearTimeout(postTurnQuotaTimer);
      postTurnQuotaTimer = null;
    }
    swarmWatcher.stop();
    const stoppedChildren = Promise.all([acp.disposeAsync(), usage.stop()]);
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
    await stoppedChildren;
  };

  return { port: actualPort, url, stop };
}

// Direct CLI execution (`npx tsx server/index.ts` or `node dist-server/server/index.js`)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const defaultCwd = process.env.AGY_GUI_CWD || PROJECT_ROOT;
  const port = Number(process.env.PORT || 4321);
  startAgyServer({ port, defaultCwd })
    .then((running) => {
      console.log(`\n  AGY // Terminal Workspace Server`);
      console.log(`  Local: ${running.url}`);
      console.log(`  Default workspace: ${defaultCwd}\n`);

      const shutdown = () => {
        void running.stop().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
