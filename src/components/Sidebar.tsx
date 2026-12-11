import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePresence } from '../hooks/usePresence';
import type { SidebarMotionPhase } from '../hooks/useSidebarMotion';
import type { SessionSummary } from '../types/acp';
import {
  applySessionOrder,
  isStandaloneWorkspacePath,
  normalizeWorkspacePath,
  type DropPosition,
} from '../data/workspaces';
import { PaneLock } from './AmbientFx';
import { ResizeHandle } from './ResizeHandle';
import { BrailleSpinner } from './TerminalWidgets';
import { clampValue, PANEL_LIMITS } from '../hooks/usePanelLayout';

export type SessionScope = 'all' | 'workspace';

type DragKind = 'workspace' | 'workspace-session' | 'standalone-session';
interface DragSource {
  kind: DragKind;
  id: string;
}
interface DropTarget {
  kind: DragKind;
  id: string;
  position: DropPosition;
}

interface SidebarProps {
  collapsed: boolean;
  motionPhase?: SidebarMotionPhase;
  motionEpoch?: number;
  sessions: SessionSummary[];
  sessionOrder?: string[];
  runningSessions: ReadonlySet<string>;
  unreadSessions?: ReadonlySet<string>;
  deletingSessions?: ReadonlySet<string>;
  activeSessionId: string | null;
  pendingSessionId?: string | null;
  activeCwd: string;
  pendingCwd: string | null;
  standaloneRoot?: string;
  sessionScope: SessionScope;
  onSessionScopeChange: (scope: SessionScope) => void;
  workspaces: string[];
  onNewSession: (targetCwd?: string) => void;
  onNewStandaloneSession: () => void;
  onSelectSession: (session: SessionSummary) => void;
  onRenameSession?: (sessionId: string, title: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onReorderWorkspaces?: (draggedPath: string, targetPath: string, position: DropPosition) => void;
  onReorderSessions?: (bucketOrderedIds: string[], draggedId: string, targetId: string, position: DropPosition) => void;
  onSelectWorkspace: (workspacePath: string) => void;
  onAddWorkspaceViaPicker: () => Promise<void>;
  onAddWorkspaceByPath: (rawPath: string) => Promise<{ ok: boolean; error?: string }>;
  onRemoveWorkspace: (workspacePath: string) => void;
  onOpenSettings: () => void;
  width?: number | null;
  workspacesHeight?: number | null;
  standaloneHeight?: number | null;
  onResizeWorkspaces?: (height: number) => void;
  onResetWorkspacesHeight?: () => void;
  onResizeStandalone?: (height: number) => void;
  onResetStandaloneHeight?: () => void;
  onResizingChange?: (axis: 'x' | 'y' | null) => void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h`;
  return `${Math.floor(diffH / 24)}d`;
}

function workspaceName(fullPath: string): string {
  const clean = normalizeWorkspacePath(fullPath);
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || clean || '~';
}

function shortHome(fullPath: string): string {
  return fullPath.replace(/^\/Users\/[^/]+/, '~');
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  motionPhase,
  motionEpoch = 0,
  sessions,
  sessionOrder = [],
  runningSessions,
  unreadSessions,
  deletingSessions,
  activeSessionId,
  pendingSessionId = null,
  activeCwd,
  pendingCwd,
  standaloneRoot,
  sessionScope,
  onSessionScopeChange,
  workspaces,
  onNewSession,
  onNewStandaloneSession,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onReorderWorkspaces,
  onReorderSessions,
  onSelectWorkspace,
  onAddWorkspaceViaPicker,
  onAddWorkspaceByPath,
  onRemoveWorkspace,
  onOpenSettings,
  width = null,
  workspacesHeight = null,
  standaloneHeight = null,
  onResizeWorkspaces,
  onResetWorkspacesHeight,
  onResizeStandalone,
  onResetStandaloneHeight,
  onResizingChange,
}) => {
  const [query, setQuery] = useState('');
  const [workspacesOpen, setWorkspacesOpen] = useState(true);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [standaloneOpen, setStandaloneOpen] = useState(true);
  const [lastWorkspaceCwd, setLastWorkspaceCwd] = useState('');
  const [addingPath, setAddingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [pathError, setPathError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const pathInputRef = useRef<HTMLInputElement | null>(null);
  const pathFocusTimerRef = useRef<number | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameOriginalRef = useRef('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const dragSourceRef = useRef<DragSource | null>(null);
  const [draggingItem, setDraggingItem] = useState<DragSource | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const sidebarStageRef = useRef<HTMLDivElement | null>(null);
  const wsListRef = useRef<HTMLDivElement | null>(null);
  const standalonePaneRef = useRef<HTMLDivElement | null>(null);

  const clearDragState = useCallback(() => {
    dragSourceRef.current = null;
    setDraggingItem(null);
    setDropTarget(null);
  }, []);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmDeleteId]);

  useEffect(() => {
    if (!renamingId) return;
    const input = renameInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [renamingId]);

  const startRename = useCallback((session: SessionSummary) => {
    const initial = session.title || '';
    renameOriginalRef.current = initial;
    setConfirmDeleteId(null);
    setRenameDraft(initial);
    setRenamingId(session.sessionId);
  }, []);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
    setRenameDraft('');
  }, []);

  const commitRename = useCallback((sessionId: string) => {
    const cleaned = renameDraft.replace(/\s+/g, ' ').trim();
    const original = renameOriginalRef.current.replace(/\s+/g, ' ').trim();
    setRenamingId(null);
    setRenameDraft('');
    if (cleaned !== original) {
      onRenameSession?.(sessionId, cleaned);
    }
  }, [onRenameSession, renameDraft]);

  const normalizedActiveCwd = normalizeWorkspacePath(activeCwd);
  const isStandaloneActive = isStandaloneWorkspacePath(activeCwd, standaloneRoot);

  useEffect(() => {
    const candidate = pendingCwd ?? activeCwd;
    if (candidate && !isStandaloneWorkspacePath(candidate, standaloneRoot)) {
      setLastWorkspaceCwd(normalizeWorkspacePath(candidate));
    }
  }, [activeCwd, pendingCwd, standaloneRoot]);

  const sessionListCwd = useMemo(() => {
    if (pendingCwd && !isStandaloneWorkspacePath(pendingCwd, standaloneRoot)) {
      return normalizeWorkspacePath(pendingCwd);
    }
    if (!isStandaloneActive && normalizedActiveCwd) {
      return normalizedActiveCwd;
    }
    if (lastWorkspaceCwd) return lastWorkspaceCwd;
    return workspaces[0] ? normalizeWorkspacePath(workspaces[0]) : '';
  }, [pendingCwd, standaloneRoot, isStandaloneActive, normalizedActiveCwd, lastWorkspaceCwd, workspaces]);

  const { workspaceSessions, standaloneSessions } = useMemo(() => {
    const wsList: SessionSummary[] = [];
    const standaloneList: SessionSummary[] = [];
    for (const s of sessions) {
      if (isStandaloneWorkspacePath(s.cwd, standaloneRoot)) {
        standaloneList.push(s);
      } else {
        wsList.push(s);
      }
    }
    return { workspaceSessions: wsList, standaloneSessions: standaloneList };
  }, [sessions, standaloneRoot]);

  const sessionCountByWs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of workspaceSessions) {
      const key = normalizeWorkspacePath(s.cwd);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [workspaceSessions]);

  const orderedWorkspaceSessions = useMemo(
    () => applySessionOrder(workspaceSessions, sessionOrder),
    [workspaceSessions, sessionOrder]
  );

  const scopedWorkspaceSessions = useMemo(() => {
    if (sessionScope === 'workspace' && sessionListCwd) {
      return orderedWorkspaceSessions.filter((s) => normalizeWorkspacePath(s.cwd) === sessionListCwd);
    }
    return orderedWorkspaceSessions;
  }, [orderedWorkspaceSessions, sessionScope, sessionListCwd]);

  const scopedWorkspaceSessionIds = useMemo(
    () => scopedWorkspaceSessions.map((s) => s.sessionId),
    [scopedWorkspaceSessions]
  );

  const filteredWorkspaceSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scopedWorkspaceSessions;
    return scopedWorkspaceSessions.filter(
      (s) => (s.title || 'Untitled session').toLowerCase().includes(q) || (s.cwd || '').toLowerCase().includes(q)
    );
  }, [scopedWorkspaceSessions, query]);

  const orderedStandaloneSessions = useMemo(
    () => applySessionOrder(standaloneSessions, sessionOrder),
    [standaloneSessions, sessionOrder]
  );

  const orderedStandaloneSessionIds = useMemo(
    () => orderedStandaloneSessions.map((s) => s.sessionId),
    [orderedStandaloneSessions]
  );

  const filteredStandaloneSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orderedStandaloneSessions;
    return orderedStandaloneSessions.filter(
      (s) => (s.title || 'New chat').toLowerCase().includes(q) || 'standalone'.includes(q)
    );
  }, [orderedStandaloneSessions, query]);

  const computeDropPosition = (e: React.DragEvent<HTMLElement>): DropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  };

  const handleItemDragStart = useCallback((kind: DragKind, id: string, e: React.DragEvent<HTMLElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('input, textarea, form')) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    const source: DragSource = { kind, id };
    dragSourceRef.current = source;
    setDraggingItem(source);
    setDropTarget(null);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('application/x-agy-reorder', JSON.stringify(source));
      e.dataTransfer.setData('text/plain', id);
    } catch {
      // ignore synthetic drag events without mutable dataTransfer
    }
  }, []);

  const handleItemDragOver = useCallback((kind: DragKind, targetId: string, e: React.DragEvent<HTMLElement>) => {
    const source = dragSourceRef.current;
    if (!source || source.kind !== kind) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (source.id === targetId) {
      setDropTarget((prev) => (prev ? null : prev));
      return;
    }
    const position = computeDropPosition(e);
    setDropTarget((prev) =>
      prev && prev.kind === kind && prev.id === targetId && prev.position === position
        ? prev
        : { kind, id: targetId, position }
    );
  }, []);

  const handleItemDragLeave = useCallback((kind: DragKind, targetId: string, e: React.DragEvent<HTMLElement>) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setDropTarget((prev) => (prev && prev.kind === kind && prev.id === targetId ? null : prev));
  }, []);

  const handleItemDrop = useCallback((kind: DragKind, targetId: string, e: React.DragEvent<HTMLElement>) => {
    let source = dragSourceRef.current;
    if (!source) {
      try {
        const raw = e.dataTransfer.getData('application/x-agy-reorder');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<DragSource>;
          if (parsed && typeof parsed.id === 'string' && parsed.kind === kind) {
            source = { kind, id: parsed.id };
          }
        }
      } catch {
        // ignore invalid payload
      }
    }
    if (!source || source.kind !== kind) {
      clearDragState();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const position =
      dropTarget && dropTarget.kind === kind && dropTarget.id === targetId
        ? dropTarget.position
        : computeDropPosition(e);
    if (source.id !== targetId) {
      if (kind === 'workspace') {
        onReorderWorkspaces?.(source.id, targetId, position);
      } else if (kind === 'workspace-session') {
        onReorderSessions?.(scopedWorkspaceSessionIds, source.id, targetId, position);
      } else {
        onReorderSessions?.(orderedStandaloneSessionIds, source.id, targetId, position);
      }
    }
    clearDragState();
  }, [clearDragState, dropTarget, onReorderSessions, onReorderWorkspaces, orderedStandaloneSessionIds, scopedWorkspaceSessionIds]);

  const minute = Math.floor(Date.now() / 60_000);
  const renderSessionRow = useCallback((session: SessionSummary, isStandaloneRow: boolean) => {
    const dragKind: DragKind = isStandaloneRow ? 'standalone-session' : 'workspace-session';
    const isActive = session.sessionId === activeSessionId;
    const isLoading = Boolean(pendingSessionId && session.sessionId === pendingSessionId);
    const isDeleting = Boolean(deletingSessions?.has(session.sessionId));
    const isConfirmingDelete = !isDeleting && confirmDeleteId === session.sessionId;
    const isRunning = runningSessions.has(session.sessionId);
    const isUnread = !isRunning && Boolean(unreadSessions?.has(session.sessionId));
    const isForked = Boolean(session.forked);
    const isRenaming = !isDeleting && renamingId === session.sessionId;
    const canDrag =
      Boolean(onReorderSessions) &&
      !isRenaming &&
      !isConfirmingDelete &&
      !isDeleting &&
      (isStandaloneRow ? orderedStandaloneSessions.length > 1 : scopedWorkspaceSessions.length > 1);
    const isDragging = draggingItem?.kind === dragKind && draggingItem.id === session.sessionId;
    const dropPos =
      dropTarget?.kind === dragKind && dropTarget.id === session.sessionId ? dropTarget.position : undefined;
    const statusPrefix = isDeleting ? 'Deleting · ' : isLoading ? 'Loading · ' : isRunning ? 'Running · ' : isUnread ? 'Unread response · ' : '';
    const locationLabel = isStandaloneRow ? 'Standalone chat (isolated)' : shortHome(session.cwd);
    return (
      <div
        key={session.sessionId}
        className="session-item"
        draggable={canDrag}
        data-session-id={session.sessionId}
        data-standalone={isStandaloneRow || undefined}
        data-active={isActive && !pendingSessionId}
        data-loading={isLoading || undefined}
        data-deleting={isDeleting || undefined}
        data-confirm-delete={isConfirmingDelete || undefined}
        data-dragging={isDragging || undefined}
        data-drop-position={dropPos}
        aria-busy={isLoading || isDeleting || undefined}
        data-running={isRunning}
        data-unread={isUnread}
        data-forked={isForked || undefined}
        data-renaming={isRenaming || undefined}
        onDragStart={canDrag ? (e) => handleItemDragStart(dragKind, session.sessionId, e) : undefined}
        onDragOver={(e) => handleItemDragOver(dragKind, session.sessionId, e)}
        onDragLeave={(e) => handleItemDragLeave(dragKind, session.sessionId, e)}
        onDrop={(e) => handleItemDrop(dragKind, session.sessionId, e)}
        onDragEnd={clearDragState}
      >
        {isRenaming ? (
          <form
            className="session-rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              commitRename(session.sessionId);
            }}
          >
            <span className="session-item-glyph">{isActive ? '❯' : ' '}</span>
            <input
              ref={renameInputRef}
              type="text"
              className="session-rename-input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  cancelRename();
                }
              }}
              onBlur={() => commitRename(session.sessionId)}
              aria-label={`Rename ${session.title || 'session'}`}
              placeholder="Session name…"
              maxLength={160}
            />
            <button
              type="submit"
              className="session-rename-btn"
              onMouseDown={(e) => e.preventDefault()}
              aria-label="Save session name"
            >
              ✓
            </button>
            <button
              type="button"
              className="session-rename-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={cancelRename}
              aria-label="Cancel rename"
            >
              ×
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              className="session-item-main"
              disabled={isDeleting}
              onClick={() => {
                setConfirmDeleteId(null);
                onSelectSession(session);
              }}
              title={`${statusPrefix}${session.title}\n${locationLabel}`}
            >
              <span className="session-item-glyph">
                {isLoading || isDeleting ? <BrailleSpinner /> : isActive && !pendingSessionId ? '❯' : ' '}
              </span>
              <span className="session-item-title">{session.title || (isStandaloneRow ? 'New chat' : 'untitled')}</span>
            </button>
            <span className="session-item-meta">
              {isDeleting ? (
                <span className="session-deleting-tag" role="status" aria-label="Deleting session">
                  del…
                </span>
              ) : isConfirmingDelete ? (
                <span className="session-delete-confirm">
                  <button
                    type="button"
                    className="session-delete-yes"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteId(null);
                      onDeleteSession?.(session.sessionId);
                    }}
                    aria-label={`Confirm delete ${session.title || 'session'}`}
                  >
                    del?
                  </button>
                  <button
                    type="button"
                    className="session-delete-no"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteId(null);
                    }}
                    aria-label="Cancel delete"
                  >
                    no
                  </button>
                </span>
              ) : (
                <>
                  {isLoading && (
                    <span className="session-loading-tag" aria-label="Loading session">
                      load
                    </span>
                  )}
                  {isForked && !isLoading && (
                    <span className="session-fork-tag" aria-label="Forked session">
                      fork
                    </span>
                  )}
                  {onRenameSession && (
                    <button
                      type="button"
                      className="session-item-action"
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(session);
                      }}
                      aria-label={`Rename ${session.title || 'session'}`}
                    >
                      ✎
                    </button>
                  )}
                  {onDeleteSession && (
                    <button
                      type="button"
                      className="session-item-action session-item-delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(null);
                        setConfirmDeleteId(session.sessionId);
                      }}
                      aria-label={`Delete ${session.title || 'session'}`}
                    >
                      ×
                    </button>
                  )}
                  {isRunning ? (
                    <span className="session-running-label" role="status" aria-label="Running">
                      <span className="session-running-light" aria-hidden="true" />
                      <span>run</span>
                    </span>
                  ) : (
                    <span className="session-item-tail">
                      {isUnread && (
                        <span
                          className="session-unread-dot"
                          role="img"
                          aria-label="Unread response"
                          title="New unread response"
                        />
                      )}
                      <span className="session-item-time tabular">
                        {formatRelativeTime(session.updatedAt)}
                      </span>
                    </span>
                  )}
                </>
              )}
            </span>
          </>
        )}
      </div>
    );
  }, [activeSessionId, pendingSessionId, deletingSessions, confirmDeleteId, runningSessions, unreadSessions, renamingId, renameDraft, onSelectSession, onRenameSession, onDeleteSession, onReorderSessions, orderedStandaloneSessions.length, scopedWorkspaceSessions.length, draggingItem, dropTarget, handleItemDragStart, handleItemDragOver, handleItemDragLeave, handleItemDrop, clearDragState, startRename, cancelRename, commitRename, minute]);

  const workspaceSessionRows = useMemo(
    () => filteredWorkspaceSessions.map((session) => renderSessionRow(session, false)),
    [filteredWorkspaceSessions, renderSessionRow]
  );

  const standaloneSessionRows = useMemo(
    () => filteredStandaloneSessions.map((session) => renderSessionRow(session, true)),
    [filteredStandaloneSessions, renderSessionRow]
  );

  const handlePickClick = async () => {
    setPicking(true);
    setPathError(null);
    try {
      await onAddWorkspaceViaPicker();
    } finally {
      setPicking(false);
    }
  };

  const handlePathSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pathDraft.trim()) return;
    setPathError(null);
    const res = await onAddWorkspaceByPath(pathDraft);
    if (res.ok) {
      setPathDraft('');
      setAddingPath(false);
    } else {
      setPathError(res.error || 'Invalid folder');
    }
  };

  useEffect(() => {
    return () => {
      if (pathFocusTimerRef.current !== null) {
        window.clearTimeout(pathFocusTimerRef.current);
        pathFocusTimerRef.current = null;
      }
    };
  }, []);

  const togglePathEntry = () => {
    setPathError(null);
    setAddingPath((prev) => {
      const next = !prev;
      if (next) {
        setWorkspacesOpen(true);
        if (pathFocusTimerRef.current !== null) {
          window.clearTimeout(pathFocusTimerRef.current);
        }
        pathFocusTimerRef.current = window.setTimeout(() => {
          pathFocusTimerRef.current = null;
          pathInputRef.current?.focus();
        }, 10);
      }
      return next;
    });
  };

  const phase: SidebarMotionPhase = motionPhase ?? (collapsed ? 'closed' : 'open');
  const isClosed = phase === 'closed';
  const isAnimating = phase === 'opening' || phase === 'closing';
  const pathFormPresence = usePresence(addingPath, 125, 155);

  const sidebarStyle = width !== null
    ? ({ '--sidebar-custom-w': `${width}px` } as React.CSSProperties)
    : undefined;

  const getWorkspacesHeight = useCallback(
    () => wsListRef.current?.getBoundingClientRect().height ?? PANEL_LIMITS.workspaces.default,
    []
  );

  const handleResizeWorkspaces = useCallback(
    (startSize: number, delta: number) => {
      if (!onResizeWorkspaces) return;
      const stageH = sidebarStageRef.current?.getBoundingClientRect().height ?? 720;
      const maxH = Math.min(PANEL_LIMITS.workspaces.max, Math.max(120, stageH - 240));
      onResizeWorkspaces(clampValue(startSize + delta, PANEL_LIMITS.workspaces.min, maxH));
    },
    [onResizeWorkspaces]
  );

  const getStandaloneHeight = useCallback(
    () => standalonePaneRef.current?.getBoundingClientRect().height ?? 160,
    []
  );

  const handleResizeStandalone = useCallback(
    (startSize: number, delta: number) => {
      if (!onResizeStandalone) return;
      const stageH = sidebarStageRef.current?.getBoundingClientRect().height ?? 720;
      const maxH = Math.min(PANEL_LIMITS.standalone.max, Math.max(120, stageH - 220));
      onResizeStandalone(clampValue(startSize - delta, PANEL_LIMITS.standalone.min, maxH));
    },
    [onResizeStandalone]
  );

  return (
    <aside
      id="sessions-sidebar"
      className="tui-sidebar"
      style={sidebarStyle}
      data-collapsed={collapsed}
      data-motion={phase}
      aria-label="Workspaces and Conversations"
      aria-hidden={isClosed || undefined}
      inert={isClosed || undefined}
    >
      <PaneLock />
      {isAnimating && (
        <div
          key={motionEpoch}
          className="pane-shutter-beam"
          data-side="left"
          data-motion={phase}
          aria-hidden="true"
        />
      )}

      <div className="sidebar-stage" ref={sidebarStageRef}>
      <div className="sidebar-top">
        <div className="sidebar-action-row">
          <button
            type="button"
            className="sidebar-new-link"
            onClick={() => onNewStandaloneSession()}
            title="New standalone chat in an isolated hidden folder"
          >
            <span>+ new chat</span>
          </button>

          <button
            type="button"
            className="sidebar-add-ws-btn"
            onClick={() => void handlePickClick()}
            disabled={picking}
            title="Add workspace folder via Finder (or click [cd] to type path)"
          >
            <span>{picking ? '…' : '+ workspace'}</span>
          </button>
        </div>

        <div className="sidebar-search">
          <span style={{ color: 'var(--fg-dim)' }}>/</span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="filter…"
            aria-label="Filter sessions"
          />
        </div>
      </div>

      {/* Workspaces section */}
      <div className="sidebar-section">
        <div className="sidebar-section-head">
          <button
            type="button"
            className="sidebar-section-toggle"
            onClick={() => setWorkspacesOpen((v) => !v)}
            aria-expanded={workspacesOpen}
          >
            <span>{workspacesOpen ? '▾' : '▸'}</span>
            <span>workspaces</span>
            <span className="sidebar-section-count tabular">({workspaces.length})</span>
          </button>

          <button
            type="button"
            className="sidebar-mini-action"
            data-active={addingPath}
            onClick={togglePathEntry}
            title="Add workspace by typing a path"
          >
            {addingPath ? '[×]' : '[cd]'}
          </button>
        </div>

        {pathFormPresence.mounted && (
          <form
            className="sidebar-add-path-form tty-line-box"
            data-presence={pathFormPresence.phase}
            onSubmit={(e) => void handlePathSubmit(e)}
          >
            <div className="sidebar-add-path-row">
              <span className="sidebar-add-path-prompt">cd</span>
              <input
                ref={pathInputRef}
                type="text"
                className="sidebar-add-path-input"
                value={pathDraft}
                onChange={(e) => {
                  setPathDraft(e.target.value);
                  if (pathError) setPathError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setAddingPath(false);
                    setPathError(null);
                  }
                }}
                placeholder="~/Desktop/project"
                aria-label="Workspace folder path"
              />
              <button type="submit" className="sidebar-mini-action" title="Add folder">
                ↵
              </button>
            </div>
            {pathError && <div className="sidebar-add-path-err">{pathError}</div>}
          </form>
        )}

        {workspacesOpen && (
          <div
            ref={wsListRef}
            className="sidebar-ws-list"
            style={
              workspacesHeight !== null
                ? { height: `${workspacesHeight}px`, maxHeight: 'none' }
                : undefined
            }
          >
            {workspaces.map((ws) => {
              const norm = normalizeWorkspacePath(ws);
              const isActive = !isStandaloneActive && norm === normalizedActiveCwd;
              const isPending = Boolean(pendingCwd) && norm === normalizeWorkspacePath(pendingCwd!);
              const count = sessionCountByWs.get(norm) || 0;
              const canDragWs = Boolean(onReorderWorkspaces) && workspaces.length > 1;
              const isDraggingWs = draggingItem?.kind === 'workspace' && draggingItem.id === norm;
              const dropPosWs =
                dropTarget?.kind === 'workspace' && dropTarget.id === norm ? dropTarget.position : undefined;
              return (
                <div
                  key={ws}
                  className="ws-item"
                  draggable={canDragWs}
                  data-active={isActive}
                  data-workspace-path={ws}
                  data-dragging={isDraggingWs || undefined}
                  data-drop-position={dropPosWs}
                  onDragStart={canDragWs ? (e) => handleItemDragStart('workspace', norm, e) : undefined}
                  onDragOver={(e) => handleItemDragOver('workspace', norm, e)}
                  onDragLeave={(e) => handleItemDragLeave('workspace', norm, e)}
                  onDrop={(e) => handleItemDrop('workspace', norm, e)}
                  onDragEnd={clearDragState}
                >
                  <button
                    type="button"
                    className="ws-item-main"
                    aria-busy={isPending || undefined}
                    aria-current={isActive ? 'location' : undefined}
                    onClick={() => onSelectWorkspace(ws)}
                  >
                    <span className="session-item-glyph">{isPending ? '…' : isActive ? '❯' : '·'}</span>
                    <span className="ws-item-name">{workspaceName(ws)}</span>
                  </button>

                  <span className="ws-item-tail">
                    {isPending && <span className="ws-item-count">opening…</span>}
                    {count > 0 && <span className="ws-item-count tabular">{count}</span>}
                    <button
                      type="button"
                      className="ws-item-action"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSessionScopeChange('workspace');
                        onNewSession(ws);
                      }}
                      title={`New session in ${workspaceName(ws)}`}
                      aria-label={`New session in ${workspaceName(ws)}`}
                    >
                      +
                    </button>
                    {workspaces.length > 1 && (
                      <button
                        type="button"
                        className="ws-item-action"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveWorkspace(ws);
                        }}
                        title={`Unpin ${workspaceName(ws)} from sidebar`}
                        aria-label={`Remove ${workspaceName(ws)}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {workspacesOpen && onResizeWorkspaces && onResetWorkspacesHeight && (
        <ResizeHandle
          axis="y"
          edge="workspaces"
          label="Resize workspaces list height"
          getStartSize={getWorkspacesHeight}
          onResize={handleResizeWorkspaces}
          onReset={onResetWorkspacesHeight}
          onActiveChange={onResizingChange}
        />
      )}

      {/* Workspace sessions pane */}
      <div
        className="sidebar-pane sidebar-sessions-pane"
        data-open={sessionsOpen}
      >
        <div className="sidebar-section-head sidebar-sessions-head">
          <button
            type="button"
            className="sidebar-section-toggle"
            onClick={() => setSessionsOpen((v) => !v)}
            aria-expanded={sessionsOpen}
          >
            <span>{sessionsOpen ? '▾' : '▸'}</span>
            <span>sessions</span>
          </button>
          <span className="sidebar-scope-switch">
            <button
              type="button"
              className="sidebar-mini-action"
              data-active={sessionScope === 'all'}
              aria-pressed={sessionScope === 'all'}
              onClick={() => onSessionScopeChange('all')}
            >
              all
            </button>
            <span style={{ color: 'var(--border-default)' }}>│</span>
            <button
              type="button"
              className="sidebar-mini-action"
              data-active={sessionScope === 'workspace'}
              aria-pressed={sessionScope === 'workspace'}
              onClick={() => onSessionScopeChange('workspace')}
              title={`Show only sessions in ${workspaceName(sessionListCwd)}`}
            >
              this
            </button>
            {sessionListCwd && (
              <>
                <span style={{ color: 'var(--border-default)' }}>│</span>
                <button
                  type="button"
                  className="sidebar-mini-action"
                  onClick={() => {
                    onSessionScopeChange('workspace');
                    onNewSession(sessionListCwd);
                  }}
                  title={`New session in ${workspaceName(sessionListCwd)}`}
                  aria-label={`New session in ${workspaceName(sessionListCwd)}`}
                >
                  +
                </button>
              </>
            )}
          </span>
        </div>

        {sessionsOpen && (
          <div className="sidebar-list sidebar-workspace-sessions-list">
            {filteredWorkspaceSessions.length === 0 ? (
              <div className="sidebar-empty-hint">
                {sessionScope === 'workspace' ? 'no sessions in this workspace' : 'no matches'}
              </div>
            ) : (
              workspaceSessionRows
            )}
          </div>
        )}
      </div>

      {standaloneOpen && onResizeStandalone && onResetStandaloneHeight && (
        <ResizeHandle
          axis="y"
          edge="standalone"
          label="Resize standalone chats height"
          getStartSize={getStandaloneHeight}
          onResize={handleResizeStandalone}
          onReset={onResetStandaloneHeight}
          keyboardSign={-1}
          onActiveChange={onResizingChange}
        />
      )}

      {/* Standalone chats pane (isolated per-chat directories) */}
      <div
        ref={standalonePaneRef}
        className="sidebar-pane sidebar-standalone-pane"
        data-open={standaloneOpen}
        data-empty={filteredStandaloneSessions.length === 0}
        data-custom-height={standaloneOpen && standaloneHeight !== null ? 'true' : undefined}
        style={
          standaloneOpen && standaloneHeight !== null
            ? { flex: `0 0 ${standaloneHeight}px`, minHeight: `${PANEL_LIMITS.standalone.min}px` }
            : undefined
        }
        aria-label="Standalone chats"
      >
        <div className="sidebar-section-head sidebar-standalone-head">
          <button
            type="button"
            className="sidebar-section-toggle"
            onClick={() => setStandaloneOpen((v) => !v)}
            aria-expanded={standaloneOpen}
          >
            <span>{standaloneOpen ? '▾' : '▸'}</span>
            <span>standalone</span>
            <span className="sidebar-section-count tabular">({standaloneSessions.length})</span>
          </button>

          <button
            type="button"
            className="sidebar-mini-action"
            onClick={() => {
              setStandaloneOpen(true);
              onNewStandaloneSession();
            }}
            title="New isolated standalone chat"
            aria-label="New standalone chat"
          >
            [+]
          </button>
        </div>

        {standaloneOpen && (
          <div className="sidebar-list sidebar-standalone-list">
            {filteredStandaloneSessions.length === 0 ? (
              <div className="sidebar-empty-hint">
                {query.trim() ? 'no matching standalone chats' : 'no standalone chats yet'}
              </div>
            ) : (
              standaloneSessionRows
            )}
          </div>
        )}
      </div>

      <div className="sidebar-foot">
        <button
          type="button"
          className="sidebar-settings-btn"
          onClick={onOpenSettings}
          title="Open Antigravity Settings (⌘,)"
        >
          <span>settings</span>
          <span className="sidebar-settings-hint">⌘,</span>
        </button>
      </div>
      </div>
    </aside>
  );
};
