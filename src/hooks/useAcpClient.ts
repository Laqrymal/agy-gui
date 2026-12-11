import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TUI_LOCAL_COMMANDS } from '../data/commands';
import { buildToolTurnDiff } from '../data/turnDiff';
import { pickThinkingVerb } from '../data/thinkingVerbs';
import {
  isStandaloneWorkspacePath,
  normalizeWorkspacePath,
  preferredWorkspaceChats,
} from '../data/workspaces';
import {
  annotateReplayedCompactions,
  applyUpdate,
  beginPromptTurn,
  conversation,
  finishStreamingEntries,
  finishTurn,
  hasPendingPermission,
  uid,
  type Conversation,
} from './conversationState';
import type {
  AttachmentItem,
  ConfigOption,
  PendingSessionInfo,
  PermissionOption,
  QueuedMessagePolicy,
  QueuedPromptItem,
  QuotaUsageResponse,
  SessionSummary,
  SwarmSnapshot,
  TurnGitDiff,
  TurnUsage,
} from '../types/acp';

const QUOTA_STORAGE_KEY = 'agy.lastQuota.v1';
const FORKED_SESSIONS_STORAGE_KEY = 'agy.forkedSessions.v1';
const MAX_STORED_FORKS = 200;
export const MAX_CACHED_SESSIONS = 30;
const AUTO_RECOVERY_DELAYS_MS = [8_000, 20_000, 45_000, 90_000];

export function shouldFallbackSessionLoad(
  action: SessionAction,
  visibleId: string,
  cachedSessionIds: ReadonlyMap<string, Conversation>,
): boolean {
  return action === 'session_load' && (!visibleId || !cachedSessionIds.has(visibleId));
}

export function nextSwarmOnSessionChange(
  prev: SwarmSnapshot | null,
  sessionId: string,
): SwarmSnapshot | null {
  if (!sessionId) return null;
  if (prev && prev.members.some((m) => m.conversationId === sessionId)) {
    return prev;
  }
  return null;
}

export function insertQueuedPrompt(
  existing: readonly QueuedPromptItem[],
  item: QueuedPromptItem,
): QueuedPromptItem[] {
  if (!item.steering) return [...existing, item];
  let insertAt = 0;
  while (insertAt < existing.length && existing[insertAt].steering) {
    insertAt += 1;
  }
  return [...existing.slice(0, insertAt), item, ...existing.slice(insertAt)];
}

export function evictInactiveSessions(
  cache: Map<string, Conversation>,
  maxSize: number,
  protectedIds: ReadonlySet<string>,
): string[] {
  if (cache.size <= maxSize) return [];
  const evicted: string[] = [];
  for (const [id, session] of cache.entries()) {
    if (cache.size <= maxSize) break;
    if (protectedIds.has(id) || session.turn !== null) continue;
    cache.delete(id);
    evicted.push(id);
  }
  return evicted;
}

interface AutoRecoveryState {
  warningEntryId?: string;
  attempts: number;
  inFlight: boolean;
  timer?: number;
}

function hasAutoModeOption(config: ConfigOption[] | undefined): boolean {
  return Boolean(
    config?.some(
      (option) =>
        option.id === 'mode' &&
        Array.isArray(option.options) &&
        option.options.some((choice) => choice.value === 'auto')
    )
  );
}

function readStoredForkIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FORKED_SESSIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0));
    }
  } catch {
    // ignore storage read errors
  }
  return new Set();
}

function writeStoredForkIds(ids: ReadonlySet<string>): void {
  try {
    const list = Array.from(ids).slice(-MAX_STORED_FORKS);
    window.localStorage.setItem(FORKED_SESSIONS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage write errors
  }
}

function buildForkTitle(parentTitle?: string): string {
  const clean = (parentTitle || '').trim().replace(/^Fork\s*·\s*/i, '');
  if (!clean || clean === 'New session' || clean === 'Untitled session' || clean === 'Forked session') {
    return 'Forked session';
  }
  return `Fork · ${clean}`;
}

function readStoredQuota(): QuotaUsageResponse | null {
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as QuotaUsageResponse;
    if (parsed && parsed.ok && Array.isArray(parsed.groups)) {
      return { ...parsed, stale: true };
    }
  } catch {
    // ignore storage read errors
  }
  return null;
}

function writeStoredQuota(quota: QuotaUsageResponse): void {
  if (!quota.ok || !Array.isArray(quota.groups)) return;
  try {
    const { stale: _stale, refreshing: _refreshing, ...clean } = quota;
    window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage write errors
  }
}

type SessionAction = 'session_new' | 'session_load' | 'session_fork';
type Packet = Record<string, unknown>;
interface SessionIndex {
  sessions: SessionSummary[];
  lastUsedSessions: Record<string, string>;
}
const emptyIndex: SessionIndex = { sessions: [], lastUsedSessions: {} };
interface SessionRequest {
  action: SessionAction;
  cwd: string;
  sessionId?: string;
  title?: string;
  purpose: 'select' | 'workspace' | 'preload' | 'startup';
  standalone?: boolean;
  updates: Packet[];
}

function notice(view: Conversation, text: string, level: 'warning' | 'error' = 'error'): Conversation {
  return {
    ...view,
    entries: [...finishStreamingEntries(view.entries), { id: uid('sys'), kind: 'system', level, text, timestamp: Date.now() }],
  };
}

export interface AcpGitOptions {
  captureDiff: boolean;
  showPromptDiff: boolean;
  includeUntracked: boolean;
  onTurnFinished?: () => void;
}

export function useAcpClient(
  authAuthenticated: boolean,
  pinnedWorkspaces: string[] | null,
  gitOptions?: AcpGitOptions
) {
  const gitOptionsRef = useRef(gitOptions);
  gitOptionsRef.current = gitOptions;
  const wsRef = useRef<WebSocket | null>(null);
  const sessions = useRef(new Map<string, Conversation>());
  const lastSessionByWorkspace = useRef(new Map<string, string>());
  const rememberedSelections = useRef(new Map<string, string>());
  const preloadAttempts = useRef(new Set<string>());
  const [lastPreloadReply, setLastPreloadReply] = useState(0);
  const earlyWorkspace = useRef<string | null>(null);
  const requests = useRef(new Map<number, SessionRequest>());
  const selectedRequest = useRef<number | null>(null);
  const nextId = useRef(0);
  const autoInit = useRef(false);
  const [view, setView] = useState(() => conversation('', '', 'New session'));
  const visible = useRef(view);
  const publishFrame = useRef(0);
  const [defaultCwd, setDefaultCwd] = useState('');
  const [standaloneRoot, setStandaloneRoot] = useState('');
  const standaloneRootRef = useRef('');
  const [pendingSession, setPendingSession] = useState<PendingSessionInfo | null>(null);
  const pendingCwd = pendingSession && !pendingSession.standalone ? pendingSession.cwd : null;
  const [wsConnected, setWsConnected] = useState(false);
  const [acpReady, setAcpReady] = useState(false);
  const [acpError, setAcpError] = useState<string>();
  const [agentInfo, setAgentInfo] = useState<{ name: string; version: string }>();
  const [tierName, setTierName] = useState<string | undefined>(undefined);
  const [index, setIndex] = useState<SessionIndex | null>(null);
  const history = index?.sessions ?? emptyIndex.sessions;
  const historyRef = useRef<SessionSummary[]>(history);
  historyRef.current = history;
  const preferredChats = useMemo(() => {
    const { sessions, lastUsedSessions } = index ?? emptyIndex;
    return preferredWorkspaceChats(sessions, lastUsedSessions);
  }, [index]);
  const [runningSessions, setRunningSessions] = useState<Set<string>>(() => new Set());
  const [awaitingApprovalSessions, setAwaitingApprovalSessions] = useState<Set<string>>(() => new Set());
  const awaitingApprovalRef = useRef<Set<string>>(awaitingApprovalSessions);
  const [unreadSessions, setUnreadSessions] = useState<Set<string>>(() => new Set());
  const unreadSessionsRef = useRef<Set<string>>(unreadSessions);
  const [deletingSessions, setDeletingSessions] = useState<Set<string>>(() => new Set());
  const [forkedSessionIds, setForkedSessionIds] = useState<Set<string>>(() => readStoredForkIds());
  const [localForkedSessions, setLocalForkedSessions] = useState<Array<{ id: string; createdAt: string }>>([]);
  const [localStandaloneSessions, setLocalStandaloneSessions] = useState<Array<{ id: string; createdAt: string }>>([]);
  const [customTitles, setCustomTitles] = useState<Record<string, string>>({});
  const customTitlesRef = useRef<Record<string, string>>(customTitles);
  const [queuedBySession, setQueuedBySession] = useState<Record<string, QueuedPromptItem[]>>({});
  const queuedBySessionRef = useRef<Record<string, QueuedPromptItem[]>>(queuedBySession);
  const [steeringSessions, setSteeringSessions] = useState<Set<string>>(() => new Set());
  const steeringSessionsRef = useRef<Set<string>>(steeringSessions);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [swarmResubscribeEpoch, setSwarmResubscribeEpoch] = useState(0);
  const prevSwarmWatchRef = useRef<{ sessionId: string; epoch: number }>({ sessionId: '', epoch: 0 });
  const deletedSessionIdsRef = useRef(new Set<string>());
  const autoRecoveryRef = useRef(new Map<string, AutoRecoveryState>());
  const sendPromptToSessionRef = useRef<(sessionId: string, text: string, attachments: AttachmentItem[]) => boolean>(() => false);
  const [quotaData, setQuotaData] = useState<QuotaUsageResponse | null>(() => readStoredQuota());
  const [quotaRefreshing, setQuotaRefreshing] = useState(false);
  const [swarm, setSwarm] = useState<SwarmSnapshot | null>(null);
  const quotaDataRef = useRef<QuotaUsageResponse | null>(quotaData);
  quotaDataRef.current = quotaData;
  const quotaFetchInFlight = useRef(false);
  const quotaRefreshingSafetyTimer = useRef<number | null>(null);

  const clearQuotaSafetyTimer = useCallback(() => {
    if (quotaRefreshingSafetyTimer.current !== null) {
      window.clearTimeout(quotaRefreshingSafetyTimer.current);
      quotaRefreshingSafetyTimer.current = null;
    }
  }, []);

  const applyQuotaUpdate = useCallback((next: QuotaUsageResponse) => {
    clearQuotaSafetyTimer();
    if (next.ok) {
      writeStoredQuota(next);
      setQuotaData({ ...next, stale: false, refreshing: false });
    } else if (!quotaDataRef.current?.ok) {
      setQuotaData(next);
    }
    setQuotaRefreshing(false);
  }, [clearQuotaSafetyTimer]);

  const refreshQuota = useCallback((options?: { force?: boolean; minAgeMs?: number }) => {
    const force = options?.force === true;
    const minAgeMs = options?.minAgeMs ?? 0;
    if (!force && minAgeMs > 0 && quotaDataRef.current?.ok && !quotaDataRef.current.stale) {
      const fetchedMs = Date.parse(quotaDataRef.current.fetchedAt);
      if (!Number.isNaN(fetchedMs) && Date.now() - fetchedMs < minAgeMs) {
        return;
      }
    }
    if (quotaFetchInFlight.current && !force) return;
    quotaFetchInFlight.current = true;
    setQuotaRefreshing(true);
    const url = force ? '/api/agy/usage?refresh=1' : '/api/agy/usage';
    fetch(url)
      .then((r) => r.json())
      .then((d: QuotaUsageResponse) => {
        if (d.ok) {
          writeStoredQuota(d);
          setQuotaData(d);
        } else if (force || !quotaDataRef.current?.ok) {
          setQuotaData(d);
        }
        if (d.refreshing && wsRef.current?.readyState === WebSocket.OPEN) {
          clearQuotaSafetyTimer();
          quotaRefreshingSafetyTimer.current = window.setTimeout(() => {
            quotaRefreshingSafetyTimer.current = null;
            setQuotaRefreshing(false);
          }, 22_000);
        } else {
          clearQuotaSafetyTimer();
          setQuotaRefreshing(false);
        }
      })
      .catch((err) => {
        if (force || !quotaDataRef.current?.ok) {
          setQuotaData({
            ok: false,
            groups: [],
            fetchedAt: new Date().toISOString(),
            error: err instanceof Error ? err.message : 'Failed to fetch agy usage',
          });
        }
        clearQuotaSafetyTimer();
        setQuotaRefreshing(false);
      })
      .finally(() => {
        quotaFetchInFlight.current = false;
      });
  }, [clearQuotaSafetyTimer]);

  useEffect(() => {
    if (!authAuthenticated) return;
    const checkStale = () => {
      if (document.visibilityState === 'hidden') return;
      refreshQuota({ minAgeMs: 45_000 });
    };
    window.addEventListener('focus', checkStale);
    document.addEventListener('visibilitychange', checkStale);
    return () => {
      window.removeEventListener('focus', checkStale);
      document.removeEventListener('visibilitychange', checkStale);
    };
  }, [authAuthenticated, refreshQuota]);

  useEffect(() => () => clearQuotaSafetyTimer(), [clearQuotaSafetyTimer]);

  const markSessionRead = useCallback((id: string) => {
    if (!id || !unreadSessionsRef.current.has(id)) return;
    const next = new Set(unreadSessionsRef.current);
    next.delete(id);
    unreadSessionsRef.current = next;
    setUnreadSessions(next);
  }, []);

  const markSessionUnread = useCallback((id: string) => {
    if (!id || unreadSessionsRef.current.has(id)) return;
    const next = new Set(unreadSessionsRef.current);
    next.add(id);
    unreadSessionsRef.current = next;
    setUnreadSessions(next);
  }, []);

  const addSteeringSession = useCallback((id: string) => {
    if (!id || steeringSessionsRef.current.has(id)) return;
    const next = new Set(steeringSessionsRef.current);
    next.add(id);
    steeringSessionsRef.current = next;
    setSteeringSessions(next);
  }, []);

  const deleteSteeringSession = useCallback((id: string): boolean => {
    if (!id || !steeringSessionsRef.current.has(id)) return false;
    const next = new Set(steeringSessionsRef.current);
    next.delete(id);
    steeringSessionsRef.current = next;
    setSteeringSessions(next);
    return true;
  }, []);

  const clearSteeringSessions = useCallback(() => {
    if (steeringSessionsRef.current.size === 0) return;
    const empty = new Set<string>();
    steeringSessionsRef.current = empty;
    setSteeringSessions(empty);
  }, []);

  const setCustomTitleEntry = useCallback((id: string, title: string) => {
    const prev = customTitlesRef.current;
    if (title) {
      if (prev[id] === title) return;
      const next = { ...prev, [id]: title };
      customTitlesRef.current = next;
      setCustomTitles(next);
    } else if (id in prev) {
      const next = { ...prev };
      delete next[id];
      customTitlesRef.current = next;
      setCustomTitles(next);
    }
  }, []);

  const resolveFallbackTitle = useCallback((id: string, cwd: string, summaries?: readonly SessionSummary[]): string => {
    const list = summaries ?? historyRef.current;
    const match = list.find((s) => s.sessionId === id);
    if (match?.title && match.title.trim()) return match.title;
    return isStandaloneWorkspacePath(cwd, standaloneRootRef.current) ? 'New chat' : 'New session';
  }, []);

  // Only a change to the selected transcript needs to render it. Background
  // conversations still consume events, including approvals and terminal replies.
  const publish = useCallback((next: Conversation, select = false, batchText = false) => {
    const previous = sessions.current.get(next.id);
    if (next.id) {
      // Delete and re-insert to keep MRU order for bounded cache eviction.
      if (previous) sessions.current.delete(next.id);
      sessions.current.set(next.id, next);
      if (sessions.current.size > MAX_CACHED_SESSIONS) {
        const protectedIds = new Set<string>([next.id]);
        if (visible.current.id) protectedIds.add(visible.current.id);
        for (const id of awaitingApprovalRef.current) protectedIds.add(id);
        for (const id of unreadSessionsRef.current) protectedIds.add(id);
        for (const id of Object.keys(queuedBySessionRef.current)) protectedIds.add(id);
        for (const id of autoRecoveryRef.current.keys()) protectedIds.add(id);
        for (const req of requests.current.values()) {
          if (req.sessionId) protectedIds.add(req.sessionId);
        }
        evictInactiveSessions(sessions.current, MAX_CACHED_SESSIONS, protectedIds);
      }
      if (select || !previous) {
        const cwd = normalizeWorkspacePath(next.cwd);
        // An unselected first visit may finish in the background. Remember it
        // without letting a late reply replace a chat the user actually chose.
        if (select || !lastSessionByWorkspace.current.has(cwd)) {
          lastSessionByWorkspace.current.set(cwd, next.id);
        }
      }
    }
    if ((previous?.turn != null) !== (next.turn !== null) ||
        (next.turn !== null && (previous?.title !== next.title || previous?.startedAt !== next.startedAt))) {
      setRunningSessions(new Set([...sessions.current.values()].filter(s => s.turn !== null).map(s => s.id)));
    }
    if (hasPendingPermission(previous) !== hasPendingPermission(next)) {
      const nextAwaiting = new Set([...sessions.current.values()].filter(hasPendingPermission).map(s => s.id));
      awaitingApprovalRef.current = nextAwaiting;
      setAwaitingApprovalSessions(nextAwaiting);
    }
    if (next.id && (select || next.turn !== null)) {
      markSessionRead(next.id);
    }
    if (select || visible.current.id === next.id) {
      visible.current = next;
      if (next.id) setSessionLoaded(sessions.current.has(next.id));
      if (batchText) {
        if (!publishFrame.current) {
          setView(next); // No frame of artificial latency for an isolated chunk.
          publishFrame.current = requestAnimationFrame(() => {
            publishFrame.current = 0;
            if (visible.current !== next) setView(visible.current);
          });
        }
      } else {
        cancelAnimationFrame(publishFrame.current);
        publishFrame.current = 0;
        setView(next);
      }
    }
  }, [markSessionRead]);

  const sendWs = useCallback((payload: Packet) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    try { socket.send(JSON.stringify(payload)); return true; } catch { return false; }
  }, []);

  const reportSystemError = useCallback((text: string) => publish(notice(visible.current, text)), [publish]);

  const clearAutoRecovery = useCallback((sessionId: string) => {
    const existing = autoRecoveryRef.current.get(sessionId);
    if (!existing) return;
    if (existing.timer !== undefined) window.clearTimeout(existing.timer);
    autoRecoveryRef.current.delete(sessionId);
  }, []);

  const clearAllAutoRecovery = useCallback(() => {
    for (const state of autoRecoveryRef.current.values()) {
      if (state.timer !== undefined) window.clearTimeout(state.timer);
    }
    autoRecoveryRef.current.clear();
  }, []);

  const attemptAutoRecoveryRef = useRef<(sessionId: string) => void>(() => {});

  const scheduleAutoRecovery = useCallback((sessionId: string, warningEntryId?: string) => {
    let state = autoRecoveryRef.current.get(sessionId);
    if (!state) {
      state = { warningEntryId, attempts: 0, inFlight: false };
      autoRecoveryRef.current.set(sessionId, state);
    } else if (warningEntryId && !state.warningEntryId) {
      state.warningEntryId = warningEntryId;
    }
    if (state.inFlight || state.timer !== undefined) return;
    if (state.attempts >= AUTO_RECOVERY_DELAYS_MS.length) {
      clearAutoRecovery(sessionId);
      return;
    }
    const delay = AUTO_RECOVERY_DELAYS_MS[state.attempts];
    state.timer = window.setTimeout(() => {
      const latest = autoRecoveryRef.current.get(sessionId);
      if (latest) latest.timer = undefined;
      attemptAutoRecoveryRef.current(sessionId);
    }, delay);
  }, [clearAutoRecovery]);

  const attemptAutoRecovery = useCallback((sessionId: string) => {
    const state = autoRecoveryRef.current.get(sessionId);
    const session = sessions.current.get(sessionId);
    if (!state || !session || state.inFlight || session.turn !== null) return;
    if (state.attempts >= AUTO_RECOVERY_DELAYS_MS.length) {
      clearAutoRecovery(sessionId);
      return;
    }
    if (state.timer !== undefined) {
      window.clearTimeout(state.timer);
      state.timer = undefined;
    }
    state.inFlight = true;
    state.attempts += 1;
    if (!sendWs({ type: 'recover_auto_mode', sessionId })) {
      state.inFlight = false;
      scheduleAutoRecovery(sessionId, state.warningEntryId);
    }
  }, [clearAutoRecovery, scheduleAutoRecovery, sendWs]);

  attemptAutoRecoveryRef.current = attemptAutoRecovery;

  useEffect(() => () => clearAllAutoRecovery(), [clearAllAutoRecovery]);

  const requestSession = useCallback((action: SessionAction, requestedCwd: string, sessionId?: string, title?: string,
    purpose: SessionRequest['purpose'] = 'select', standalone = false) => {
    const cwd = normalizeWorkspacePath(requestedCwd);
    const isStandalone = standalone || isStandaloneWorkspacePath(cwd, standaloneRootRef.current);
    const background = purpose === 'preload';
    if (!background) earlyWorkspace.current = null;
    if (action === 'session_load' && sessionId) {
      if (deletedSessionIdsRef.current.has(sessionId)) return;
      const cached = sessions.current.get(sessionId);
      if (cached) {
        if (background) return;
        selectedRequest.current = null;
        setPendingSession(null);
        publish(cached, true);
        if (autoRecoveryRef.current.has(sessionId)) {
          attemptAutoRecovery(sessionId);
        }
        return;
      }
      for (const [id, req] of requests.current) {
        if (req.action === action && req.sessionId === sessionId) {
          if (background) return;
          selectedRequest.current = id;
          setPendingSession({
            action: req.action,
            cwd,
            sessionId: req.sessionId,
            title: title || req.title,
            isStartup: purpose === 'startup',
            standalone: isStandalone || req.standalone,
          });
          return;
        }
      }
    }
    const reqId = ++nextId.current;
    const useStartupMode = action === 'session_load' && purpose !== 'select';
    const payload: Packet = {
      type: action,
      reqId,
      ...(action === 'session_new' && isStandalone ? { standalone: true } : { cwd }),
      ...(sessionId ? { sessionId } : {}),
      ...(useStartupMode ? { useStartupMode: true } : {}),
    };
    if (!sendWs(payload)) {
      if (!background) reportSystemError('Not connected. The workspace did not change.');
      return;
    }
    requests.current.set(reqId, { action, cwd, sessionId, title, purpose, standalone: isStandalone, updates: [] });
    if (!background) {
      autoInit.current = true;
      selectedRequest.current = reqId;
      setPendingSession({
        action,
        cwd: isStandalone ? (standaloneRootRef.current || cwd || 'standalone') : cwd,
        sessionId,
        title,
        isStartup: purpose === 'startup',
        standalone: isStandalone,
      });
    }
  }, [attemptAutoRecovery, publish, reportSystemError, sendWs]);

  const selectWorkspace = useCallback((path: string) => {
    const cwd = normalizeWorkspacePath(path);
    if (!cwd) return;
    if (earlyWorkspace.current) {
      earlyWorkspace.current = null;
      setPendingSession(null);
    }
    const selected = selectedRequest.current;
    if (selected !== null && requests.current.get(selected)?.cwd === cwd) return;

    const lastId = lastSessionByWorkspace.current.get(cwd);
    const cached = lastId ? sessions.current.get(lastId) : undefined;
    if (cached) {
      if (selected === null && visible.current.id === cached.id) return;
      // The existing chat-selection path uses the current in-memory session,
      // including background updates, without sending session/load.
      requestSession('session_load', cwd, cached.id, cached.title);
      return;
    }

    // A -> B -> C -> B before either reply: reselect B's outstanding request.
    let pending: number | undefined;
    for (const [id, request] of requests.current) {
      if (request.cwd === cwd) pending = id;
    }
    if (pending !== undefined) {
      const existingReq = requests.current.get(pending);
      selectedRequest.current = pending;
      setPendingSession({
        action: existingReq?.action ?? 'session_load',
        cwd,
        sessionId: existingReq?.sessionId,
        title: existingReq?.title,
      });
      return;
    }
    if (!index) {
      earlyWorkspace.current = cwd;
      setPendingSession({ action: 'session_load', cwd });
      return;
    }
    const saved = preferredChats.get(cwd);
    if (saved) requestSession('session_load', cwd, saved.sessionId, saved.title, 'workspace');
    else requestSession('session_new', cwd);
  }, [index, preferredChats, requestSession]);

  useEffect(() => {
    if (view.turn === null || view.cancelling) return;
    const timer = window.setInterval(() => {
      const current = visible.current;
      if (current.turn === null || current.cancelling || /^(Executing|Awaiting) /.test(current.activity)) return;
      const verb = pickThinkingVerb(current.verb.active);
      publish({ ...current, verb, activity: verb.active + '…' });
    }, 7500);
    return () => window.clearInterval(timer);
  }, [view.turn, view.cancelling, publish]);

  const dispatchQueuedPrompt = useCallback((sessionId: string, expectedItemId?: string): boolean => {
    const queued = queuedBySessionRef.current[sessionId];
    if (!queued || queued.length === 0) return false;
    const target = expectedItemId ? queued.find((item) => item.id === expectedItemId) : queued[0];
    if (!target) return false;
    const sent = sendPromptToSessionRef.current(sessionId, target.text, target.attachments);
    if (!sent) return false;
    const latest = queuedBySessionRef.current[sessionId] ?? [];
    const rest = latest.filter((item) => item.id !== target.id);
    const nextMap = { ...queuedBySessionRef.current };
    if (rest.length > 0) nextMap[sessionId] = rest;
    else delete nextMap[sessionId];
    queuedBySessionRef.current = nextMap;
    setQueuedBySession(nextMap);
    if (!rest.some((item) => item.steering)) {
      deleteSteeringSession(sessionId);
    }
    return true;
  }, [deleteSteeringSession]);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | undefined;
    const cancelTimers = new Map<string, number>();
    function clearCancelTimer(id: string) {
      window.clearTimeout(cancelTimers.get(id));
      cancelTimers.delete(id);
    }
    function resetConnectionState(preserveSwarm = false) {
      for (const id of cancelTimers.keys()) clearCancelTimer(id);
      cancelAnimationFrame(publishFrame.current);
      publishFrame.current = 0;
      const last = visible.current;
      if (last.turn !== null) {
        const interrupted = notice(finishTurn(last, { stopReason: 'disconnected' }),
          'Connection lost before the turn finished. Check the session before retrying.', 'warning');
        visible.current = interrupted;
        setView(interrupted);
      }
      sessions.current.clear();
      lastSessionByWorkspace.current.clear();
      preloadAttempts.current.clear();
      earlyWorkspace.current = null;
      setSessionLoaded(false);
      setIndex(null);
      requests.current.clear();
      setRunningSessions(new Set());
      const emptyAwaiting = new Set<string>();
      awaitingApprovalRef.current = emptyAwaiting;
      setAwaitingApprovalSessions(emptyAwaiting);
      const emptyUnread = new Set<string>();
      unreadSessionsRef.current = emptyUnread;
      setUnreadSessions(emptyUnread);
      setDeletingSessions(new Set());
      setLocalStandaloneSessions([]);
      selectedRequest.current = null;
      setPendingSession(null);
      clearSteeringSessions();
      const prevQueued = queuedBySessionRef.current;
      let hadSteeringFlag = false;
      const cleanedQueued: Record<string, QueuedPromptItem[]> = {};
      for (const [sid, items] of Object.entries(prevQueued)) {
        cleanedQueued[sid] = items.map((item) => {
          if (!item.steering) return item;
          hadSteeringFlag = true;
          const { steering: _steering, ...rest } = item;
          return rest;
        });
      }
      if (hadSteeringFlag) {
        queuedBySessionRef.current = cleanedQueued;
        setQueuedBySession(cleanedQueued);
      }
      setSwarmResubscribeEpoch((n) => n + 1);
      if (!preserveSwarm) setSwarm(null);
      clearAllAutoRecovery();
      autoInit.current = false;
    }

    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(protocol + '//' + location.host + '/ws');
      wsRef.current = ws;
      ws.onopen = () => {
        if (closed || wsRef.current !== ws) return;
        setWsConnected(true);
        sendWs({ type: 'init_acp' });
      };
      ws.onmessage = (evt) => {
        if (closed || wsRef.current !== ws) return;
        let msg: Packet;
        try { msg = JSON.parse(String(evt.data)); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        const reqId = msg.reqId as number;
        if (msg.type === 'hello') {
          if (msg.agentInfo) setAgentInfo(msg.agentInfo as typeof agentInfo);
          if (typeof msg.acpError === 'string') setAcpError(msg.acpError);
          if (typeof msg.standaloneRoot === 'string') {
            const normRoot = normalizeWorkspacePath(msg.standaloneRoot);
            standaloneRootRef.current = normRoot;
            setStandaloneRoot(normRoot);
          }
          if (typeof msg.defaultCwd === 'string') {
            setDefaultCwd(msg.defaultCwd);
            if (!visible.current.id) publish({ ...visible.current, cwd: msg.defaultCwd });
          }
          return;
        }
        if (msg.type === 'quota_updated' && msg.quota && typeof msg.quota === 'object') {
          applyQuotaUpdate(msg.quota as QuotaUsageResponse);
          return;
        }
        if (msg.type === 'quota_refreshing') {
          const active = Boolean(msg.refreshing);
          if (!active) clearQuotaSafetyTimer();
          setQuotaRefreshing(active);
          return;
        }
        if (msg.type === 'swarm_state') {
          const targetId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
          if (targetId === visible.current.id) {
            setSwarm((msg.swarm as SwarmSnapshot | null | undefined) ?? null);
          }
          return;
        }
        if (msg.type === 'acp_status') {
          if (msg.sessionsInvalidated) resetConnectionState(Boolean(msg.ready));
          setAcpReady(Boolean(msg.ready));
          if (msg.agentInfo) setAgentInfo(msg.agentInfo as typeof agentInfo);
          setAcpError(typeof msg.error === 'string' ? msg.error : undefined);
          if (msg.ready) sendWs({ type: 'session_list' });
          return;
        }
        if (msg.type === 'session_list') {
          const deleted = deletedSessionIdsRef.current;
          const incomingSessions = ((msg.sessions ?? []) as SessionSummary[]).filter(
            (s) => !deleted.has(s.sessionId),
          );
          if (msg.sessionTitles && typeof msg.sessionTitles === 'object' && !Array.isArray(msg.sessionTitles)) {
            const prevCustomTitles = customTitlesRef.current;
            const incoming = msg.sessionTitles as Record<string, string>;
            customTitlesRef.current = incoming;
            setCustomTitles(incoming);
            for (const [sid, cached] of Array.from(sessions.current.entries())) {
              const custom = incoming[sid];
              if (custom) {
                if (cached.title !== custom) publish({ ...cached, title: custom });
              } else if (sid in prevCustomTitles) {
                const reverted = resolveFallbackTitle(sid, cached.cwd, incomingSessions);
                if (cached.title !== reverted) publish({ ...cached, title: reverted });
              }
            }
            const activeId = visible.current.id;
            if (activeId && !sessions.current.has(activeId)) {
              const activeCustom = incoming[activeId];
              if (activeCustom && visible.current.title !== activeCustom) {
                publish({ ...visible.current, title: activeCustom });
              } else if (!activeCustom && activeId in prevCustomTitles) {
                const reverted = resolveFallbackTitle(activeId, visible.current.cwd, incomingSessions);
                if (visible.current.title !== reverted) publish({ ...visible.current, title: reverted });
              }
            }
          }
          const rawLastUsed = (msg.lastUsedSessions ?? {}) as Record<string, string>;
          const filteredLastUsed: Record<string, string> = {};
          for (const [cwdKey, savedId] of Object.entries(rawLastUsed)) {
            if (!deleted.has(savedId)) filteredLastUsed[cwdKey] = savedId;
          }
          setIndex({ sessions: incomingSessions, lastUsedSessions: filteredLastUsed });
          return;
        }
        if (msg.type === 'session_renamed' && typeof msg.sessionId === 'string') {
          const id = msg.sessionId;
          const nextTitle = typeof msg.title === 'string' ? msg.title.trim() : '';
          setCustomTitleEntry(id, nextTitle);
          const existing = sessions.current.get(id);
          if (existing) {
            const targetTitle = nextTitle || resolveFallbackTitle(id, existing.cwd);
            if (existing.title !== targetTitle) {
              publish({ ...existing, title: targetTitle });
            }
          }
          if (!nextTitle) {
            sendWs({ type: 'session_list' });
          }
          return;
        }
        if (msg.type === 'session_deleted' && typeof msg.sessionId === 'string') {
          const id = msg.sessionId;
          deletedSessionIdsRef.current.add(id);
          clearCancelTimer(id);
          clearAutoRecovery(id);
          deleteSteeringSession(id);
          for (const [reqKey, req] of Array.from(requests.current.entries())) {
            if (req.sessionId === id) {
              requests.current.delete(reqKey);
              if (req.purpose === 'preload') setLastPreloadReply(reqKey);
              if (selectedRequest.current === reqKey) {
                selectedRequest.current = null;
                setPendingSession(null);
              }
            }
          }
          sessions.current.delete(id);
          for (const [cwdKey, savedId] of lastSessionByWorkspace.current.entries()) {
            if (savedId === id) lastSessionByWorkspace.current.delete(cwdKey);
          }
          setDeletingSessions((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          setRunningSessions((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          setAwaitingApprovalSessions((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            awaitingApprovalRef.current = next;
            return next;
          });
          markSessionRead(id);
          setLocalForkedSessions((prev) => prev.filter((item) => item.id !== id));
          setLocalStandaloneSessions((prev) => prev.filter((item) => item.id !== id));
          setForkedSessionIds((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            writeStoredForkIds(next);
            return next;
          });
          setCustomTitleEntry(id, '');
          if (id in queuedBySessionRef.current) {
            const nextMap = { ...queuedBySessionRef.current };
            delete nextMap[id];
            queuedBySessionRef.current = nextMap;
            setQueuedBySession(nextMap);
          }

          const remaining = historyRef.current.filter((s) => s.sessionId !== id);
          historyRef.current = remaining;
          setIndex((prev) => {
            if (!prev) return prev;
            const nextLast: Record<string, string> = {};
            for (const [cwdKey, savedId] of Object.entries(prev.lastUsedSessions)) {
              if (savedId !== id) nextLast[cwdKey] = savedId;
            }
            return {
              sessions: prev.sessions.filter((s) => s.sessionId !== id),
              lastUsedSessions: nextLast,
            };
          });

          if (visible.current.id === id) {
            setSessionLoaded(false);
            const targetCwd = normalizeWorkspacePath(visible.current.cwd);
            const wasStandalone = isStandaloneWorkspacePath(targetCwd, standaloneRootRef.current);
            if (wasStandalone) {
              const fallback = remaining.find((s) => isStandaloneWorkspacePath(s.cwd, standaloneRootRef.current));
              if (fallback) {
                requestSession('session_load', fallback.cwd, fallback.sessionId, fallback.title || 'Untitled session', 'select', true);
              } else {
                requestSession('session_new', standaloneRootRef.current || '', undefined, 'New chat', 'select', true);
              }
            } else {
              const fallback = remaining.find((s) => normalizeWorkspacePath(s.cwd) === targetCwd);
              if (fallback) {
                requestSession('session_load', fallback.cwd, fallback.sessionId, fallback.title || 'Untitled session');
              } else {
                requestSession('session_new', visible.current.cwd);
              }
            }
          }
          sendWs({ type: 'session_list' });
          return;
        }
        if (msg.type === 'session_created' || msg.type === 'session_loaded') {
          const req = requests.current.get(reqId);
          if (!req) return;
          requests.current.delete(reqId);
          if (req.purpose === 'preload') setLastPreloadReply(reqId);
          const select = selectedRequest.current === reqId;
          if (select) { selectedRequest.current = null; setPendingSession(null); }
          const res = (msg.result ?? {}) as Packet;
          const id = msg.type === 'session_loaded' ? msg.sessionId : res.sessionId;
          if (typeof id !== 'string' || !id || (req.action === 'session_load' && id !== req.sessionId)) {
            if (select) {
              reportSystemError('The agent did not confirm the selected session.');
              if (shouldFallbackSessionLoad(req.action, visible.current.id, sessions.current)) {
                requestSession(
                  'session_new',
                  req.standalone ? (standaloneRootRef.current || req.cwd) : req.cwd,
                  undefined,
                  req.standalone ? 'New chat' : undefined,
                  req.purpose === 'startup' ? 'startup' : 'select',
                  Boolean(req.standalone),
                );
              }
            }
            return;
          }
          if (deletedSessionIdsRef.current.has(id)) {
            return;
          }
          const parent = msg.forked && req.sessionId ? sessions.current.get(req.sessionId) : undefined;
          const actualCwd = typeof msg.cwd === 'string' && msg.cwd ? normalizeWorkspacePath(msg.cwd) : req.cwd;
          const isStandalone =
            msg.standalone === true ||
            req.standalone === true ||
            isStandaloneWorkspacePath(actualCwd, standaloneRootRef.current);
          const customTitle = customTitlesRef.current[id];
          const initialTitle =
            customTitle ||
            req.title ||
            (msg.forked ? buildForkTitle(parent?.title) : isStandalone ? 'New chat' : 'New session');
          let next = conversation(id, actualCwd, initialTitle);
          if (parent) {
            next.entries = finishTurn({
              ...parent,
              entries: parent.entries.filter(e => e.kind !== 'permission' || e.permission.resolved),
            }).entries;
            next.plan = parent.plan;
            next.usage = parent.usage;
          }
          // Do not infer an active permission mode from the GUI's startup defaults.
          next.config = Array.isArray(res.configOptions) ? res.configOptions as ConfigOption[]
            : parent?.config ?? next.config.filter(option => option.id !== 'mode');
          const meta = res._meta as { antigravity?: { tier?: { name?: string } } } | undefined;
          if (meta?.antigravity?.tier?.name) setTierName(meta.antigravity.tier.name);
          for (const params of req.updates) if (params.sessionId === id) next = applyUpdate(next, params);
          if (customTitle) next = { ...next, title: customTitle };
          // A startup-mode response is newer than the configuration in the replay.
          if ((req.action === 'session_new' || (req.action === 'session_load' && req.purpose !== 'select')) &&
              Array.isArray(res.configOptions) && res.configOptions.some(option => option.id === 'mode')) {
            next.config = res.configOptions as ConfigOption[];
          }
          let modeWarningId: string | undefined;
          if (typeof res.modeWarning === 'string') {
            modeWarningId = uid('sys');
            next = {
              ...next,
              entries: [
                ...next.entries,
                { id: modeWarningId, kind: 'system', level: 'warning', text: res.modeWarning, timestamp: Date.now() },
              ],
            };
          }
          if (req.action === 'session_load') next = annotateReplayedCompactions(finishTurn(next));
          publish(next, select);
          if (modeWarningId) {
            scheduleAutoRecovery(id, modeWarningId);
          } else if (hasAutoModeOption(next.config) && autoRecoveryRef.current.size > 0) {
            for (const degradedId of Array.from(autoRecoveryRef.current.keys())) {
              if (degradedId !== id) attemptAutoRecovery(degradedId);
            }
          }
          if (msg.forked) {
            const createdAt = new Date().toISOString();
            setLocalForkedSessions((prev) => [{ id, createdAt }, ...prev.filter((item) => item.id !== id)]);
            setForkedSessionIds((prev) => {
              if (prev.has(id)) return prev;
              const updated = new Set(prev);
              updated.add(id);
              writeStoredForkIds(updated);
              return updated;
            });
          } else if (msg.type === 'session_created' && isStandalone) {
            const createdAt = new Date().toISOString();
            setLocalStandaloneSessions((prev) => [{ id, createdAt }, ...prev.filter((item) => item.id !== id)]);
          }
          if (msg.type === 'session_created') sendWs({ type: 'session_list' });
          return;
        }
        if (msg.type === 'session_update') {
          const params = msg.params as Packet | undefined;
          if (!params || typeof params.sessionId !== 'string') return;
          if (deletedSessionIdsRef.current.has(params.sessionId)) return;
          const target = sessions.current.get(params.sessionId);
          if (target) {
            const kind = (params.update as Packet | undefined)?.sessionUpdate;
            let next = applyUpdate(target, params);
            const pinnedTitle = customTitlesRef.current[params.sessionId];
            if (pinnedTitle && next.title !== pinnedTitle) {
              next = { ...next, title: pinnedTitle };
            }
            if (next !== target) publish(next, false, kind === 'agent_message_chunk' || kind === 'agent_thought_chunk');
            if (
              kind === 'config_option_update' &&
              autoRecoveryRef.current.has(params.sessionId) &&
              hasAutoModeOption(next.config)
            ) {
              attemptAutoRecovery(params.sessionId);
            }
          }
          else for (const req of requests.current.values()) {
            if (req.action !== 'session_load' || req.sessionId === params.sessionId) req.updates.push(params);
          }
          return;
        }
        const failed = msg.type === 'error' && requests.current.get(reqId);
        if (failed) {
          requests.current.delete(reqId);
          if (failed.purpose === 'preload') setLastPreloadReply(reqId);
          if (selectedRequest.current === reqId) {
            selectedRequest.current = null; setPendingSession(null);
            reportSystemError(String(msg.message || 'Session request failed'));
            if (shouldFallbackSessionLoad(failed.action, visible.current.id, sessions.current)) {
              requestSession(
                'session_new',
                failed.standalone ? (standaloneRootRef.current || failed.cwd) : failed.cwd,
                undefined,
                failed.standalone ? 'New chat' : undefined,
                failed.purpose === 'startup' ? 'startup' : 'select',
                Boolean(failed.standalone),
              );
            }
          }
          return;
        }
        if (msg.type === 'error' && msg.action === 'session_list') setIndex(prev => prev ?? emptyIndex);
        if (msg.type === 'error' && msg.action === 'recover_auto_mode') {
          const recoveryId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
          const recovery = recoveryId ? autoRecoveryRef.current.get(recoveryId) : undefined;
          if (recovery) {
            recovery.inFlight = false;
            scheduleAutoRecovery(recoveryId, recovery.warningEntryId);
          }
          return;
        }
        if (msg.type === 'error' && msg.action === 'delete_session') {
          const failedId = typeof msg.sessionId === 'string' ? msg.sessionId : '';
          if (failedId) {
            setDeletingSessions((prev) => {
              if (!prev.has(failedId)) return prev;
              const next = new Set(prev);
              next.delete(failedId);
              return next;
            });
          }
          reportSystemError(String(msg.message || 'Failed to delete session'));
          return;
        }
        const current = sessions.current.get(String(msg.sessionId ?? ''));
        if (!current) {
          if (msg.type === 'error') reportSystemError(String(msg.message || 'ACP request error'));
          return;
        }
        const res = (msg.result ?? {}) as Packet;
        if (msg.type === 'config_updated' && Array.isArray(res.configOptions)) {
          publish({ ...current, config: res.configOptions as ConfigOption[] });
        } else if (msg.type === 'auto_mode_recovery') {
          const recovery = autoRecoveryRef.current.get(current.id);
          if (!recovery) return;
          recovery.inFlight = false;
          const nextConfig = Array.isArray(res.configOptions) ? (res.configOptions as ConfigOption[]) : undefined;
          if (msg.ok === true && nextConfig) {
            const warningId = recovery.warningEntryId;
            clearAutoRecovery(current.id);
            const cleanedEntries = warningId
              ? current.entries.filter((entry) => entry.id !== warningId)
              : current.entries;
            publish({ ...current, config: nextConfig, entries: cleanedEntries });
          } else {
            if (nextConfig && nextConfig.length > current.config.length) {
              publish({ ...current, config: nextConfig });
            }
            scheduleAutoRecovery(current.id, recovery.warningEntryId);
          }
        } else if (msg.type === 'permission_request') {
          const requestId = String(msg.requestId);
          publish({
            ...current, entries: [...finishStreamingEntries(current.entries), {
              id: 'perm_' + requestId, kind: 'permission',
              permission: {
                requestId, sessionId: current.id, toolCall: (msg.toolCall ?? {}) as Packet,
                options: (msg.options ?? []) as PermissionOption[]
              }
            }]
          });
        } else if (msg.type === 'permission_resolved') {
          publish({
            ...current, entries: current.entries.map(e => {
              if (e.kind !== 'permission' || e.permission.requestId !== msg.requestId) return e;
              const match = e.permission.options.find(o => o.optionId === msg.optionId);
              const cancelled = msg.optionId == null || msg.cancelled === true;
              return {
                ...e, permission: {
                  ...e.permission, resolved: {
                    optionId: String(msg.optionId ?? ''), cancelled,
                    optionName: cancelled ? 'Cancelled' : String(msg.name ?? match?.name ?? msg.optionId),
                    kind: typeof msg.kind === 'string' ? msg.kind : match?.kind,
                  }
                }
              };
            })
          });
        } else if (msg.type === 'error') {
          let next = current;
          if (msg.action === 'prompt' || msg.action === 'cancel') {
            if (current.turn !== reqId) return;
            clearCancelTimer(current.id);
            if (msg.action === 'prompt') {
              deleteSteeringSession(current.id);
              next = finishTurn(current, {
                stopReason: 'error',
                errorMessage: String(msg.message || 'ACP request error'),
              });
              if (visible.current.id !== current.id) {
                markSessionUnread(current.id);
              }
            } else {
              next = { ...current, cancelling: false };
            }
          }
          publish(notice(next, String(msg.message || 'ACP request error')));
        } else if (current.turn !== null && current.turn === reqId) {
          if (msg.type === 'turn_started') {
            const now = Date.now();
            if (current.usage.compacting) {
              publish({
                ...current,
                activity: 'Compacting context…',
                startedAt: current.startedAt ?? now,
                updatedAt: now,
              });
            } else {
              const verb = pickThinkingVerb(current.verb.active);
              publish({ ...current, verb, activity: verb.active + '…', startedAt: now, updatedAt: now });
            }
          } else if (msg.type === 'turn_finished') {
            clearCancelTimer(current.id);
            let finished = finishTurn(current, res as { stopReason?: string; usage?: TurnUsage });
            const diffCwd = typeof msg.cwd === 'string' && msg.cwd ? msg.cwd : current.cwd;
            const rawDiff = msg.turnDiff as TurnGitDiff | null | undefined;
            const resolvedDiff: TurnGitDiff | null =
              rawDiff && Array.isArray(rawDiff.files) && rawDiff.files.length > 0
                ? { source: 'git', ...rawDiff }
                : gitOptionsRef.current?.showPromptDiff !== false
                  ? buildToolTurnDiff(finished.entries, diffCwd)
                  : null;
            if (resolvedDiff && resolvedDiff.files.length > 0) {
              finished = {
                ...finished,
                entries: [
                  ...finished.entries,
                  { id: uid('td'), kind: 'turn_diff', cwd: diffCwd, diff: resolvedDiff },
                ],
              };
            }
            publish(finished);
            if (autoRecoveryRef.current.has(current.id)) {
              attemptAutoRecovery(current.id);
            }
            if (visible.current.id !== current.id && res.stopReason !== 'cancelled') {
              markSessionUnread(current.id);
            }
            gitOptionsRef.current?.onTurnFinished?.();
            sendWs({ type: 'session_list' });
            const wasSteering = deleteSteeringSession(current.id);
            const queued = queuedBySessionRef.current[current.id];
            if (queued && queued.length > 0 && (wasSteering || res.stopReason !== 'cancelled')) {
              const nextItemId = queued[0].id;
              queueMicrotask(() => {
                dispatchQueuedPrompt(current.id, nextItemId);
              });
            }
          } else if (msg.type === 'turn_cancelled') {
            clearCancelTimer(current.id);
            publish({ ...current, cancelling: true });
            cancelTimers.set(current.id, window.setTimeout(() => {
              clearCancelTimer(current.id);
              const latest = sessions.current.get(current.id);
              if (latest?.turn === reqId) {
                publish(finishTurn(latest, { stopReason: 'cancelled' }));
                const wasSteering = deleteSteeringSession(current.id);
                const queued = queuedBySessionRef.current[current.id];
                if (wasSteering && queued && queued.length > 0) {
                  const nextItemId = queued[0].id;
                  queueMicrotask(() => {
                    dispatchQueuedPrompt(current.id, nextItemId);
                  });
                }
              }
            }, 5000));
          }
        }
      };
      ws.onclose = () => {
        if (closed || wsRef.current !== ws) return;
        resetConnectionState(false);
        wsRef.current = null;
        setAcpReady(false); setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 2200);
      };
    }
    connect();
    return () => {
      cancelAnimationFrame(publishFrame.current);
      publishFrame.current = 0;
      closed = true;
      for (const id of cancelTimers.keys()) clearCancelTimer(id);
      window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [applyQuotaUpdate, attemptAutoRecovery, clearAllAutoRecovery, clearAutoRecovery, clearQuotaSafetyTimer, clearSteeringSessions, deleteSteeringSession, dispatchQueuedPrompt, markSessionRead, markSessionUnread, publish, reportSystemError, requestSession, resolveFallbackTitle, scheduleAutoRecovery, sendWs, setCustomTitleEntry]);

  useEffect(() => {
    if (!authAuthenticated || !wsConnected || !acpReady || !pinnedWorkspaces) return;
    if (earlyWorkspace.current) {
      if (index) selectWorkspace(earlyWorkspace.current);
    } else if (view.cwd && !autoInit.current) {
      const cwd = normalizeWorkspacePath(view.cwd);
      const pinned = pinnedWorkspaces.some(pin => normalizeWorkspacePath(pin) === cwd);
      if (pinned && !view.id && !index) return;
      const saved = pinned ? preferredChats.get(cwd) : undefined;
      const isStandalone = isStandaloneWorkspacePath(cwd, standaloneRootRef.current);
      if (view.id) requestSession('session_load', view.cwd, view.id, view.title, 'select', isStandalone); // Reconnect, not a cold launch.
      else if (saved) requestSession('session_load', view.cwd, saved.sessionId, saved.title, 'startup');
      else requestSession('session_new', view.cwd, undefined, undefined, 'startup');
    }
  }, [authAuthenticated, wsConnected, acpReady, index, pinnedWorkspaces, preferredChats, sessionLoaded, view.cwd, view.id, view.title, requestSession, selectWorkspace]);

  // Only a confirmed, visible selection counts as use. Replaying a chat in
  // the background must not change which chat is remembered on the next launch.
  useEffect(() => {
    const cwd = normalizeWorkspacePath(view.cwd);
    if (isStandaloneWorkspacePath(cwd, standaloneRootRef.current)) return;
    if (view.id && sessions.current.has(view.id) && rememberedSelections.current.get(cwd) !== view.id) {
      if (sendWs({ type: 'remember_session', cwd, sessionId: view.id })) rememberedSelections.current.set(cwd, view.id);
    }
  }, [view.cwd, view.id, sendWs]);

  useEffect(() => {
    if (!authAuthenticated || !acpReady || !wsConnected || !view.id || !index || !pinnedWorkspaces || pendingCwd) return;
    // Yield to startup paint and explicit navigation. Never dispatch a batch
    // of ACP requests, and never retry a failing pin in a background loop.
    const timer = window.setTimeout(() => {
      const pending = [...requests.current.values()];
      if (selectedRequest.current !== null || pending.some(req => req.purpose === 'preload') ||
          !sessions.current.has(visible.current.id)) return;
      for (const path of pinnedWorkspaces) {
        const cwd = normalizeWorkspacePath(path);
        const saved = preferredChats.get(cwd);
        if (!saved || lastSessionByWorkspace.current.has(cwd) || preloadAttempts.current.has(cwd) ||
            pending.some(req => req.cwd === cwd)) continue;
        preloadAttempts.current.add(cwd);
        requestSession('session_load', cwd, saved.sessionId, saved.title, 'preload');
        break;
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [authAuthenticated, acpReady, wsConnected, view.id, index, pendingCwd, lastPreloadReply, pinnedWorkspaces, preferredChats, requestSession]);

  const sendPromptToSession = useCallback((sessionId: string, text: string, attachments: AttachmentItem[]): boolean => {
    const target = sessions.current.get(sessionId);
    if ((!text.trim() && !attachments.length) || !target || target.turn !== null || !acpReady) return false;
    const promptBlocks: Array<Record<string, unknown>> = [];
    for (const att of attachments) {
      if (att.kind === 'image' && att.base64) {
        promptBlocks.push({
          type: 'image',
          data: att.base64,
          mimeType: att.mimeType || 'image/png',
        });
      } else if (att.kind === 'file' && att.textContent !== undefined) {
        promptBlocks.push({
          type: 'resource',
          resource: {
            uri: att.path ? `file://${att.path}` : `file:///${att.name}`,
            mimeType: att.mimeType || 'text/plain',
            text: att.textContent,
          },
        });
      }
    }
    if (text.trim()) {
      promptBlocks.push({ type: 'text', text });
    }

    const reqId = ++nextId.current;
    const gOpts = gitOptionsRef.current;
    if (
      !sendWs({
        type: 'prompt',
        sessionId: target.id,
        cwd: target.cwd,
        prompt: promptBlocks,
        captureDiff: Boolean(gOpts?.captureDiff),
        includeUntracked: gOpts?.includeUntracked !== false,
        reqId,
      })
    ) {
      return false;
    }
    const now = Date.now();
    publish(beginPromptTurn(target, reqId, text, attachments, now));
    return true;
  }, [acpReady, publish, sendWs]);
  sendPromptToSessionRef.current = sendPromptToSession;

  const sendPrompt = useCallback((text: string, attachments: AttachmentItem[]): boolean => {
    const current = visible.current;
    if (!current.id || earlyWorkspace.current || selectedRequest.current !== null || current.turn !== null) {
      return false;
    }
    return sendPromptToSession(current.id, text, attachments);
  }, [sendPromptToSession]);

  const enqueuePrompt = useCallback((
    text: string,
    attachments: AttachmentItem[],
    policy: QueuedMessagePolicy,
  ): boolean => {
    const current = visible.current;
    if ((!text.trim() && !attachments.length) || !current.id || earlyWorkspace.current || selectedRequest.current !== null ||
      !acpReady || !sessions.current.has(current.id)) {
      return false;
    }
    if (current.turn === null) {
      return sendPromptToSession(current.id, text, attachments);
    }
    const steer = policy === 'send-immediately';
    const item: QueuedPromptItem = {
      id: uid('q'),
      text,
      attachments: [...attachments],
      queuedAt: Date.now(),
      steering: steer || undefined,
    };
    const existing = queuedBySessionRef.current[current.id] ?? [];
    const nextList = insertQueuedPrompt(existing, item);
    const nextMap = { ...queuedBySessionRef.current, [current.id]: nextList };
    queuedBySessionRef.current = nextMap;
    setQueuedBySession(nextMap);

    if (steer) {
      addSteeringSession(current.id);
      if (!current.cancelling && sendWs({ type: 'cancel', sessionId: current.id, reqId: current.turn })) {
        publish({ ...current, cancelling: true });
      }
    }
    return true;
  }, [acpReady, addSteeringSession, publish, sendPromptToSession, sendWs]);

  const removeQueuedPrompt = useCallback((itemId: string): QueuedPromptItem | null => {
    const id = visible.current.id;
    if (!id) return null;
    const list = queuedBySessionRef.current[id];
    if (!list || list.length === 0) return null;
    const target = list.find((item) => item.id === itemId) ?? null;
    if (!target) return null;
    const rest = list.filter((item) => item.id !== itemId);
    const nextMap = { ...queuedBySessionRef.current };
    if (rest.length > 0) nextMap[id] = rest;
    else delete nextMap[id];
    if (!rest.some((item) => item.steering)) {
      deleteSteeringSession(id);
    }
    queuedBySessionRef.current = nextMap;
    setQueuedBySession(nextMap);
    return target;
  }, [deleteSteeringSession]);

  const popLastQueuedPrompt = useCallback((): QueuedPromptItem | null => {
    const id = visible.current.id;
    if (!id) return null;
    const list = queuedBySessionRef.current[id];
    if (!list || list.length === 0) return null;
    const last = list[list.length - 1];
    return removeQueuedPrompt(last.id);
  }, [removeQueuedPrompt]);

  const steerQueuedPrompt = useCallback((itemId: string): boolean => {
    const current = visible.current;
    if (!current.id || !acpReady || !sessions.current.has(current.id)) return false;
    const list = queuedBySessionRef.current[current.id];
    if (!list || list.length === 0) return false;
    const target = list.find((item) => item.id === itemId);
    if (!target) return false;

    if (current.turn === null) {
      const sent = sendPromptToSession(current.id, target.text, target.attachments);
      if (sent) removeQueuedPrompt(itemId);
      return sent;
    }
    if (!target.steering) {
      const steered: QueuedPromptItem = { ...target, steering: true };
      const rest = list.filter((item) => item.id !== itemId);
      const nextMap = { ...queuedBySessionRef.current, [current.id]: insertQueuedPrompt(rest, steered) };
      queuedBySessionRef.current = nextMap;
      setQueuedBySession(nextMap);
    }
    addSteeringSession(current.id);
    if (!current.cancelling && sendWs({ type: 'cancel', sessionId: current.id, reqId: current.turn })) {
      publish({ ...current, cancelling: true });
    }
    return true;
  }, [acpReady, addSteeringSession, publish, removeQueuedPrompt, sendPromptToSession, sendWs]);

  const cancelTurn = useCallback(() => {
    const current = visible.current;
    if (current.id) deleteSteeringSession(current.id);
    if (current.turn !== null && !current.cancelling &&
      sendWs({ type: 'cancel', sessionId: current.id, reqId: current.turn })) publish({ ...current, cancelling: true });
  }, [deleteSteeringSession, publish, sendWs]);
  const respondPermission = useCallback((requestId: string, optionId: string) => {
    sendWs({ type: 'permission_response', requestId, optionId, sessionId: visible.current.id });
  }, [sendWs]);
  const setConfigOption = useCallback((configId: string, value: string) => {
    if (visible.current.id && selectedRequest.current === null) {
      if (configId === 'mode') clearAutoRecovery(visible.current.id);
      sendWs({ type: 'set_config', sessionId: visible.current.id, configId, value });
    }
  }, [clearAutoRecovery, sendWs]);
  const createStandaloneSession = useCallback(() => {
    requestSession('session_new', standaloneRootRef.current || '', undefined, 'New chat', 'select', true);
  }, [requestSession]);
  const createNewSession = useCallback((cwd?: string) => {
    if (cwd) {
      requestSession('session_new', cwd);
      return;
    }
    if (pendingSession) {
      if (pendingSession.standalone) {
        createStandaloneSession();
      } else {
        requestSession('session_new', pendingSession.cwd);
      }
      return;
    }
    if (isStandaloneWorkspacePath(visible.current.cwd, standaloneRootRef.current)) {
      createStandaloneSession();
      return;
    }
    requestSession('session_new', visible.current.cwd);
  }, [createStandaloneSession, pendingSession, requestSession]);
  const forkSession = useCallback(() => {
    const current = visible.current;
    if (current.id) {
      requestSession(
        'session_fork',
        current.cwd,
        current.id,
        undefined,
        'select',
        isStandaloneWorkspacePath(current.cwd, standaloneRootRef.current)
      );
    }
  }, [requestSession]);
  const selectSession = useCallback((s: SessionSummary) => {
    requestSession('session_load', s.cwd, s.sessionId, s.title || 'Untitled session');
  }, [requestSession]);

  const renameSession = useCallback((sessionId: string, rawTitle: string) => {
    if (!sessionId) return;
    const cleanTitle = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 160);
    setCustomTitleEntry(sessionId, cleanTitle);
    const existing = sessions.current.get(sessionId);
    if (existing) {
      const targetTitle = cleanTitle || resolveFallbackTitle(sessionId, existing.cwd);
      if (existing.title !== targetTitle) {
        publish({ ...existing, title: targetTitle });
      }
    }
    sendWs({ type: 'rename_session', sessionId, title: cleanTitle });
  }, [publish, resolveFallbackTitle, sendWs, setCustomTitleEntry]);

  const deleteSession = useCallback((sessionId: string) => {
    if (!sessionId) return;
    const targetCwd =
      sessions.current.get(sessionId)?.cwd ||
      historyRef.current.find((s) => s.sessionId === sessionId)?.cwd;
    setDeletingSessions((prev) => {
      if (prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.add(sessionId);
      return next;
    });
    const reqId = ++nextId.current;
    if (!sendWs({ type: 'delete_session', sessionId, ...(targetCwd ? { cwd: targetCwd } : {}), reqId })) {
      setDeletingSessions((prev) => {
        if (!prev.has(sessionId)) return prev;
        const next = new Set(prev);
        next.delete(sessionId);
        return next;
      });
      reportSystemError('Not connected. Could not delete session.');
    }
  }, [reportSystemError, sendWs]);

  const markTurnDiffReverted = useCallback((entryId: string) => {
    const current = visible.current;
    if (!current.id) return;
    publish({
      ...current,
      entries: current.entries.map((entry) =>
        entry.kind === 'turn_diff' && entry.id === entryId
          ? { ...entry, diff: { ...entry.diff, reverted: true } }
          : entry
      ),
    });
  }, [publish]);

  // The CLI's history can lag a just-started turn or a freshly forked chat before
  // its first message. Keep those chats immediately visible and reachable in the sidebar.
  const listedSessions = useMemo(() => {
    const annotatedHistory = history.map((s) => {
      const custom = customTitles[s.sessionId];
      const isForked = forkedSessionIds.has(s.sessionId);
      const local = sessions.current.get(s.sessionId);
      const title =
        custom ||
        ((!s.title || s.title === 'Untitled session') && local?.title
          ? local.title
          : s.title);
      if (!isForked && title === s.title) return s;
      return { ...s, title, ...(isForked ? { forked: true } : {}) };
    });
    const knownIds = new Set(annotatedHistory.map(s => s.sessionId));
    const missing: SessionSummary[] = [];
    const addedMissing = new Set<string>();
    for (const item of localForkedSessions) {
      if (knownIds.has(item.id) || addedMissing.has(item.id)) continue;
      const session = sessions.current.get(item.id);
      if (session) {
        addedMissing.add(item.id);
        missing.push({
          sessionId: item.id,
          title: customTitles[item.id] || session.title,
          cwd: session.cwd,
          updatedAt: session.startedAt ? new Date(session.startedAt).toISOString() : item.createdAt,
          forked: true,
        });
      }
    }
    for (const item of localStandaloneSessions) {
      if (knownIds.has(item.id) || addedMissing.has(item.id)) continue;
      const session = sessions.current.get(item.id);
      if (session && (item.id === view.id || session.entries.length > 0)) {
        addedMissing.add(item.id);
        missing.push({
          sessionId: item.id,
          title: customTitles[item.id] || session.title || 'New chat',
          cwd: session.cwd,
          updatedAt: item.createdAt,
        });
      }
    }
    const trackedIds = new Set([...runningSessions, ...awaitingApprovalSessions, ...unreadSessions]);
    for (const id of trackedIds) {
      if (knownIds.has(id) || addedMissing.has(id)) continue;
      const session = sessions.current.get(id);
      if (session) {
        addedMissing.add(id);
        missing.push({
          sessionId: id,
          title: customTitles[id] || session.title,
          cwd: session.cwd,
          updatedAt: new Date(session.startedAt ?? session.updatedAt).toISOString(),
          forked: forkedSessionIds.has(id) || undefined,
        });
      }
    }
    return missing.length ? [...missing, ...annotatedHistory] : annotatedHistory;
  }, [history, runningSessions, awaitingApprovalSessions, unreadSessions, localForkedSessions, localStandaloneSessions, forkedSessionIds, customTitles, view.id, view.title, view.entries.length]);
  const activeQueuedPrompts = useMemo(
    () => (view.id ? queuedBySession[view.id] ?? [] : []),
    [queuedBySession, view.id],
  );
  const commands = useMemo(() => [...TUI_LOCAL_COMMANDS, ...view.commands], [view.commands]);
  const switchingSession = pendingSession !== null;
  const isSteeringActive = Boolean(view.id && view.cancelling && steeringSessions.has(view.id));
  const isStandaloneSession = isStandaloneWorkspacePath(view.cwd, standaloneRoot);
  const pendingStatusText = pendingSession
    ? pendingSession.standalone
      ? pendingSession.action === 'session_fork'
        ? 'forking standalone chat…'
        : pendingSession.action === 'session_new'
          ? 'creating standalone chat…'
          : 'loading standalone chat…'
      : pendingSession.cwd !== normalizeWorkspacePath(view.cwd)
        ? 'switching workspace…'
        : pendingSession.action === 'session_fork'
          ? 'forking session…'
          : pendingSession.action === 'session_new'
            ? 'creating session…'
            : 'loading session…'
    : undefined;
  const submitStatus = !wsConnected ? 'reconnecting…' : pendingStatusText ? pendingStatusText :
    !acpReady || !view.id || !sessionLoaded ? 'waiting for session…' : isSteeringActive ? 'steering…' : view.cancelling ? 'cancelling…' : undefined;
  const refreshSessions = useCallback(() => sendWs({ type: 'session_list' }), [sendWs]);
  useEffect(() => {
    const currentId = view.id || '';
    setSwarm((prev) => nextSwarmOnSessionChange(prev, currentId));
    if (!wsConnected) return;
    const prevWatch = prevSwarmWatchRef.current;
    const forceResubscribe =
      Boolean(currentId) &&
      prevWatch.sessionId === currentId &&
      prevWatch.epoch !== swarmResubscribeEpoch;
    prevSwarmWatchRef.current = { sessionId: currentId, epoch: swarmResubscribeEpoch };
    if (forceResubscribe) {
      sendWs({ type: 'watch_swarm', sessionId: null });
    }
    sendWs({ type: 'watch_swarm', sessionId: currentId || null });
  }, [wsConnected, view.id, swarmResubscribeEpoch, sendWs]);

  return {
    wsConnected, acpReady, acpError, agentInfo, tierName, defaultCwd, standaloneRoot, isStandaloneSession, cwd: view.cwd, pendingCwd, pendingSession, switchingSession, submitStatus,
    reportSystemError, sessionId: view.id || null, sessionTitle: view.title, sessions: listedSessions, runningSessions, awaitingApprovalSessions, unreadSessions, deletingSessions,
    configOptions: view.config, commands, entries: view.entries, queuedPrompts: activeQueuedPrompts,
    plan: view.plan, swarm, usage: view.usage, quotaData, quotaRefreshing, refreshQuota, isStreaming: view.turn !== null, turnStartedAt: view.startedAt,
    activeVerb: isSteeringActive ? 'Steering…' : view.cancelling ? 'Cancelling…' : view.activity,
    sendPrompt, enqueuePrompt, removeQueuedPrompt, popLastQueuedPrompt, steerQueuedPrompt, cancelTurn, respondPermission,
    setConfigOption, createNewSession, createStandaloneSession, forkSession, selectSession, renameSession, deleteSession, selectWorkspace, markTurnDiffReverted, refreshSessions
  };
}
