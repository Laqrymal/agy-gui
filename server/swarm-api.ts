import { watch, type FSWatcher } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isValidSessionId } from './workspace-api.js';
import type {
  SwarmBoardPost,
  SwarmMemberInfo,
  SwarmMemberState,
  SwarmPlanInfo,
  SwarmPlanThread,
  SwarmSnapshot,
} from '../src/types/acp.js';

const MENTION_RE = /(?:^|[\s([{"'`])@([a-z0-9][a-z0-9_-]{0,31})\b/gi;
const MAX_POSTS = 500;
const MAX_POST_CHARS = 48_000;

export function getBrainRoot(override?: string): string {
  const raw =
    override ||
    process.env.AGY_BRAIN_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
  return path.resolve(raw);
}

export function resolveSwarmDir(sessionId: string, brainRoot = getBrainRoot()): string | null {
  const id = sessionId.trim();
  if (!isValidSessionId(id)) return null;
  const root = path.resolve(brainRoot);
  const swarmDir = path.resolve(root, id, '.system_generated', 'swarm');
  const rel = path.relative(root, swarmDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return swarmDir;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readJsonOptional(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractMentions(text: string): string[] {
  const found = new Set<string>();
  MENTION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_RE.exec(text)) !== null) {
    found.add(match[1].toLowerCase());
  }
  return Array.from(found);
}

function deriveMemberState(raw: Record<string, unknown>): SwarmMemberState {
  const phase = String(raw.phase || '').toUpperCase();
  const desired = String(raw.desired_state || '').toUpperCase();
  const wake = String(raw.wake_mode || '').toLowerCase();
  if (raw.killed === true || phase === 'KILLED' || desired === 'KILLED') {
    return 'killed';
  }
  if (phase === 'RUNNING') {
    return wake === 'working' ? 'working' : 'waiting';
  }
  if (phase === 'WAITING' || phase === 'IDLE') {
    return 'waiting';
  }
  if (desired === 'RUNNING' && wake === 'working') {
    return 'working';
  }
  return 'stopped';
}

function memberSortKey(m: SwarmMemberInfo): number {
  if (m.role === 'coordinator' || m.name === 'coordinator') return 0;
  if (m.state === 'working') return 1;
  if (m.state === 'waiting') return m.name === 'monitor' ? 3 : 2;
  if (m.state === 'stopped') return 4;
  return 5;
}

function parsePlan(raw: Record<string, unknown> | null): SwarmPlanInfo | undefined {
  if (!raw) return undefined;
  const goalObj = asRecord(raw.goal);
  const goalTitle = typeof goalObj.title === 'string' ? goalObj.title.trim() : '';
  const goalLine = typeof goalObj.line === 'string' ? goalObj.line.trim() : '';
  const rawTasks = asRecord(raw.tasks);
  const tasks: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawTasks)) {
    if (typeof v === 'string' && v.trim()) tasks[k] = v.trim();
  }
  const threads: SwarmPlanThread[] = [];
  if (Array.isArray(raw.threads)) {
    for (const item of raw.threads) {
      const obj = asRecord(item);
      const id = typeof obj.id === 'string' ? obj.id : `thread-${threads.length + 1}`;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      const goal = typeof obj.goal === 'string' ? obj.goal.trim() : '';
      const taskList = Array.isArray(obj.tasks)
        ? obj.tasks.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];
      if (title || goal || taskList.length) {
        threads.push({ id, title, goal, tasks: taskList });
      }
    }
  }
  if (!goalTitle && !goalLine && !Object.keys(tasks).length && !threads.length) return undefined;
  return { goalTitle, goalLine, tasks, threads };
}

async function readBoardPosts(filePath: string): Promise<SwarmBoardPost[]> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    return [];
  }
  const lines = raw.split(/\r?\n/);
  const parsedPosts: Array<Omit<SwarmBoardPost, 'mentions'>> = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const seq = Number(parsed.seq);
      const agent = typeof parsed.agent === 'string' ? parsed.agent : 'unknown';
      const fullText = typeof parsed.text === 'string' ? parsed.text : '';
      const text =
        fullText.length > MAX_POST_CHARS
          ? fullText.slice(0, MAX_POST_CHARS) + '\n…[truncated]'
          : fullText;
      const time = typeof parsed.time === 'string' ? parsed.time : '';
      const kind = typeof parsed.kind === 'string' ? parsed.kind : 'post';
      const requestId = typeof parsed.request_id === 'string' ? parsed.request_id : undefined;
      parsedPosts.push({
        seq: Number.isFinite(seq) ? seq : parsedPosts.length + 1,
        agent,
        text,
        time,
        kind,
        requestId,
      });
    } catch {
      // Skip partial trailing line while agy appends to board.jsonl
    }
  }
  const recent = parsedPosts.length > MAX_POSTS ? parsedPosts.slice(-MAX_POSTS) : parsedPosts;
  return recent.map((post) => ({
    ...post,
    mentions: extractMentions(post.text),
  }));
}

export async function readSwarmSnapshot(
  sessionId: string,
  brainRoot = getBrainRoot()
): Promise<SwarmSnapshot | null> {
  const swarmDir = resolveSwarmDir(sessionId, brainRoot);
  if (!swarmDir) return null;

  const [swarmMeta, membersDoc, planDoc, posts] = await Promise.all([
    readJsonOptional(path.join(swarmDir, 'swarm.json')),
    readJsonOptional(path.join(swarmDir, 'members.json')),
    readJsonOptional(path.join(swarmDir, 'plan.json')),
    readBoardPosts(path.join(swarmDir, 'board.jsonl')),
  ]);

  if (!swarmMeta && !membersDoc) return null;

  const plan = parsePlan(planDoc);
  const lastPostByAgent = new Map<string, { seq: number; time: string }>();
  for (const post of posts) {
    lastPostByAgent.set(post.agent, { seq: post.seq, time: post.time });
  }

  const rawMembers = asRecord(membersDoc?.members);
  const members: SwarmMemberInfo[] = Object.entries(rawMembers).map(([name, val]) => {
    const m = asRecord(val);
    const state = deriveMemberState(m);
    const lastPost = lastPostByAgent.get(name);
    return {
      name,
      conversationId: typeof m.conversation_id === 'string' ? m.conversation_id : '',
      role: typeof m.role === 'string' ? m.role : name === 'coordinator' ? 'coordinator' : 'worker',
      state,
      phase: typeof m.phase === 'string' ? m.phase : '',
      wakeMode: typeof m.wake_mode === 'string' ? m.wake_mode : '',
      model:
        (typeof m.applied_model === 'string' && m.applied_model) ||
        (typeof m.model === 'string' && m.model) ||
        (typeof m.desired_model === 'string' && m.desired_model) ||
        '',
      workspaceMode: typeof m.workspace_mode === 'string' ? m.workspace_mode : 'inherit',
      killed: state === 'killed',
      lastReadSeq: Number(m.last_read_seq) || 0,
      waitSince: Number(m.wait_since) || 0,
      task: plan?.tasks[name],
      lastPostSeq: lastPost?.seq,
      lastPostTime: lastPost?.time,
    };
  });

  members.sort((a, b) => {
    const ka = memberSortKey(a);
    const kb = memberSortKey(b);
    if (ka !== kb) return ka - kb;
    return a.name.localeCompare(b.name);
  });

  const counts = {
    working: 0,
    waiting: 0,
    stopped: 0,
    killed: 0,
    totalPosts: posts.length ? posts[posts.length - 1].seq : 0,
  };
  for (const m of members) {
    counts[m.state] += 1;
  }

  const title =
    (typeof membersDoc?.title === 'string' && membersDoc.title.trim()) ||
    (plan?.goalTitle && plan.goalTitle) ||
    'Active Swarm';

  return {
    swarmId:
      (typeof swarmMeta?.swarm_id === 'string' && swarmMeta.swarm_id) ||
      sessionId,
    title,
    createdAt: typeof swarmMeta?.created_at === 'string' ? swarmMeta.created_at : undefined,
    backend: typeof swarmMeta?.backend === 'string' ? swarmMeta.backend : undefined,
    updatedAt: Date.now(),
    members,
    posts,
    plan,
    counts,
  };
}

const SWARM_WATCH_FILES = ['swarm.json', 'members.json', 'plan.json', 'board.jsonl'] as const;

async function statSwarmFiles(swarmDir: string): Promise<string> {
  const parts = await Promise.all(
    SWARM_WATCH_FILES.map(async (name) => {
      try {
        const st = await fs.stat(path.join(swarmDir, name));
        return `${st.mtimeMs}:${st.size}`;
      } catch {
        return '-';
      }
    })
  );
  return parts.join('|');
}

function fingerprintSnapshot(snap: SwarmSnapshot | null): string {
  if (!snap) return 'none';
  const firstPost = snap.posts[0];
  const lastPost = snap.posts[snap.posts.length - 1];
  const memberSig = snap.members
    .map((m) =>
      [
        m.name,
        m.state,
        m.phase,
        m.wakeMode,
        m.model,
        m.workspaceMode,
        m.lastReadSeq,
        m.waitSince,
        m.task ?? '',
        m.lastPostSeq ?? 0,
        m.lastPostTime ?? '',
      ].join(':')
    )
    .join('\x1f');
  const planSig = snap.plan
    ? JSON.stringify({
        goalTitle: snap.plan.goalTitle,
        goalLine: snap.plan.goalLine,
        tasks: Object.keys(snap.plan.tasks)
          .sort()
          .map((k) => [k, snap.plan!.tasks[k]]),
        threads: snap.plan.threads,
      })
    : '';
  return `${snap.swarmId}|${snap.title}|${snap.posts.length}|${firstPost?.seq ?? 0}|${lastPost?.seq ?? 0}|${lastPost?.text.length ?? 0}|${lastPost?.time ?? ''}|${memberSig}|${planSig}`;
}

interface WatchedSession {
  sessionId: string;
  swarmDir: string;
  fsWatcher: FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  lastFingerprint: string;
  lastStatSig: string;
  lastSnapshot: SwarmSnapshot | null;
  hasSnapshot: boolean;
  refreshInFlight: boolean;
  refreshPending: boolean;
  generation: number;
  pendingForceListeners: Set<(snapshot: SwarmSnapshot | null) => void>;
  subscribers: Set<(snapshot: SwarmSnapshot | null) => void>;
}

export class SwarmWatchManager {
  private readonly brainRoot: string;
  private readonly watched = new Map<string, WatchedSession>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(brainRoot = getBrainRoot()) {
    this.brainRoot = path.resolve(brainRoot);
  }

  public subscribe(
    sessionId: string,
    listener: (snapshot: SwarmSnapshot | null) => void
  ): () => void {
    const key = sessionId.trim();
    const swarmDir = resolveSwarmDir(key, this.brainRoot);
    if (!swarmDir) {
      let active = true;
      queueMicrotask(() => {
        if (active) listener(null);
      });
      return () => {
        active = false;
      };
    }

    let entry = this.watched.get(key);
    if (!entry) {
      entry = {
        sessionId: key,
        swarmDir,
        fsWatcher: null,
        debounceTimer: null,
        lastFingerprint: '',
        lastStatSig: '',
        lastSnapshot: null,
        hasSnapshot: false,
        refreshInFlight: false,
        refreshPending: false,
        generation: 0,
        pendingForceListeners: new Set(),
        subscribers: new Set(),
      };
      this.watched.set(key, entry);
      this.tryAttachFsWatch(entry);
      this.ensurePolling();
    }

    entry.subscribers.add(listener);
    void this.refreshEntry(entry, listener);

    return () => {
      const current = this.watched.get(key);
      if (!current) return;
      current.subscribers.delete(listener);
      current.pendingForceListeners.delete(listener);
      if (current.subscribers.size === 0) {
        this.disposeEntry(current);
        this.watched.delete(key);
        if (this.watched.size === 0 && this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
      }
    };
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const entry of this.watched.values()) {
      this.disposeEntry(entry);
    }
    this.watched.clear();
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      for (const entry of this.watched.values()) {
        if (!entry.fsWatcher) this.tryAttachFsWatch(entry);
        void this.refreshEntry(entry);
      }
    }, 1200);
    this.pollTimer.unref?.();
  }

  private tryAttachFsWatch(entry: WatchedSession): void {
    if (entry.fsWatcher) return;
    try {
      entry.fsWatcher = watch(entry.swarmDir, { persistent: false }, () => {
        if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
        entry.debounceTimer = setTimeout(() => {
          entry.debounceTimer = null;
          void this.refreshEntry(entry);
        }, 80);
      });
      entry.fsWatcher.on('error', () => {
        entry.fsWatcher?.close();
        entry.fsWatcher = null;
      });
    } catch {
      // Directory does not exist yet (not a swarm session yet); poll will detect creation
      entry.fsWatcher = null;
    }
  }

  private async refreshEntry(
    entry: WatchedSession,
    forceNotifyListener?: (snapshot: SwarmSnapshot | null) => void
  ): Promise<void> {
    if (this.watched.get(entry.sessionId) !== entry) return;
    if (forceNotifyListener) {
      entry.pendingForceListeners.add(forceNotifyListener);
    }
    if (entry.refreshInFlight) {
      entry.refreshPending = true;
      return;
    }

    entry.refreshInFlight = true;
    try {
      while (this.watched.get(entry.sessionId) === entry) {
        entry.refreshPending = false;
        const gen = ++entry.generation;
        const forceListeners = Array.from(entry.pendingForceListeners);
        entry.pendingForceListeners.clear();

        const statSig = await statSwarmFiles(entry.swarmDir);
        if (this.watched.get(entry.sessionId) !== entry || entry.generation !== gen) break;

        if (entry.hasSnapshot && statSig === entry.lastStatSig) {
          for (const listener of forceListeners) {
            if (entry.subscribers.has(listener)) {
              try {
                listener(entry.lastSnapshot);
              } catch {
                // ignore listener errors
              }
            }
          }
        } else {
          const snap = await readSwarmSnapshot(entry.sessionId, this.brainRoot).catch(() => null);
          if (this.watched.get(entry.sessionId) !== entry || entry.generation !== gen) break;
          entry.lastStatSig = statSig;
          entry.lastSnapshot = snap;
          entry.hasSnapshot = true;
          if (snap && !entry.fsWatcher) {
            this.tryAttachFsWatch(entry);
          }
          const fp = fingerprintSnapshot(snap);
          if (fp !== entry.lastFingerprint) {
            entry.lastFingerprint = fp;
            for (const listener of entry.subscribers) {
              try {
                listener(snap);
              } catch {
                // ignore listener errors
              }
            }
          } else {
            for (const listener of forceListeners) {
              if (entry.subscribers.has(listener)) {
                try {
                  listener(snap);
                } catch {
                  // ignore listener errors
                }
              }
            }
          }
        }

        if (!entry.refreshPending) break;
      }
    } finally {
      entry.refreshInFlight = false;
    }
  }

  private disposeEntry(entry: WatchedSession): void {
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    try {
      entry.fsWatcher?.close();
    } catch {
      // ignore close errors
    }
    entry.fsWatcher = null;
  }
}
