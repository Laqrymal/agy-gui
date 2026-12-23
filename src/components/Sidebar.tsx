import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePresence } from '../hooks/usePresence';
import type { SidebarMotionPhase } from '../hooks/useSidebarMotion';
import type { SessionSummary, ThemeId } from '../types/acp';
import {
  applySessionOrder,
  isStandaloneWorkspacePath,
  normalizeWorkspacePath,
  type DropPosition,
} from '../data/workspaces';
import { PaneLock } from './AmbientFx';
import { FoldBody } from './FoldBody';
import { ResizeHandle } from './ResizeHandle';
import { BrailleSpinner } from './TerminalWidgets';
import { clampValue, PANEL_LIMITS } from '../hooks/usePanelLayout';
import { formatRelativeTimeLocalized, useI18n } from '../i18n';

const SESSIONS_PAGE_SIZE = 5;

const ChevronIcon: React.FC<{ open: boolean; className?: string }> = ({ open, className }) => (
  <svg
    className={className ? `tree-chevron-svg ${className}` : 'tree-chevron-svg'}
    data-open={open}
    width="10"
    height="10"
    viewBox="0 0 10 10"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M3.25 1.85L6.75 5L3.25 8.15"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
  </svg>
);

const EmptyNodeIcon: React.FC = () => (
  <svg
    className="tree-node-empty-svg"
    width="10"
    height="10"
    viewBox="0 0 10 10"
    fill="none"
    aria-hidden="true"
  >
    <rect x="3.75" y="3.75" width="2.5" height="2.5" stroke="currentColor" strokeWidth="1.1" />
  </svg>
);

const PlusIcon: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
    <path d="M5 1.75V8.25M1.75 5H8.25" stroke="currentColor" strokeWidth="1.35" strokeLinecap="square" />
  </svg>
);

const CloseIcon: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
    <path d="M2.25 2.25L7.75 7.75M7.75 2.25L2.25 7.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="square" />
  </svg>
);

const EditIcon: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
    <path
      d="M6.85 1.5L8.5 3.15L3.35 8.3L1.5 8.5L1.7 6.65L6.85 1.5Z"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinejoin="miter"
    />
  </svg>
);

const MoreChevronIcon: React.FC<{ up?: boolean }> = ({ up = false }) => (
  <svg
    className="ws-more-icon"
    data-up={up || undefined}
    width="9"
    height="9"
    viewBox="0 0 10 10"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M2 3.5L5 6.75L8 3.5"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
  </svg>
);

type DragKind = 'workspace' | 'workspace-session' | 'standalone-session';
interface DragSource {
  kind: DragKind;
  id: string;
  workspaceKey?: string;
}
interface DropTarget {
  kind: DragKind;
  id: string;
  position: DropPosition;
  workspaceKey?: string;
}

interface SidebarProps {
  theme?: ThemeId;
  collapsed: boolean;
  motionPhase?: SidebarMotionPhase;
  motionEpoch?: number;
  sessions: SessionSummary[];
  sessionOrder?: string[];
  runningSessions: ReadonlySet<string>;
  awaitingApprovalSessions?: ReadonlySet<string>;
  unreadSessions?: ReadonlySet<string>;
  deletingSessions?: ReadonlySet<string>;
  activeSessionId: string | null;
  pendingSessionId?: string | null;
  activeCwd: string;
  pendingCwd: string | null;
  standaloneRoot?: string;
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
  standaloneHeight?: number | null;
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
  theme = 'obsidian-amber',
  collapsed,
  motionPhase,
  motionEpoch = 0,
  sessions,
  sessionOrder = [],
  runningSessions,
  awaitingApprovalSessions,
  unreadSessions,
  deletingSessions,
  activeSessionId,
  pendingSessionId = null,
  activeCwd,
  pendingCwd,
  standaloneRoot,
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
  standaloneHeight = null,
  onResizeStandalone,
  onResetStandaloneHeight,
  onResizingChange,
}) => {
  const { locale, tr } = useI18n();
  const [query, setQuery] = useState('');
  const [workspacesOpen, setWorkspacesOpen] = useState(true);
  const [standaloneOpen, setStandaloneOpen] = useState(true);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Set<string>>(() => new Set());
  const [visibleCountByWs, setVisibleCountByWs] = useState<Record<string, number>>({});
  const [revealedFromByWs, setRevealedFromByWs] = useState<Record<string, number>>({});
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

  const expandWorkspace = useCallback((normCwd: string) => {
    if (!normCwd) return;
    setExpandedWorkspaces((prev) => {
      if (prev.has(normCwd)) return prev;
      const next = new Set(prev);
      next.add(normCwd);
      return next;
    });
  }, []);

  const toggleWorkspaceExpanded = useCallback((normCwd: string) => {
    setExpandedWorkspaces((prev) => {
      const next = new Set(prev);
      if (next.has(normCwd)) next.delete(normCwd);
      else next.add(normCwd);
      return next;
    });
    setRevealedFromByWs((prev) => {
      if (!(normCwd in prev)) return prev;
      const next = { ...prev };
      delete next[normCwd];
      return next;
    });
  }, []);

  const showMoreSessions = useCallback((normCwd: string) => {
    setVisibleCountByWs((prev) => {
      const current = prev[normCwd] ?? SESSIONS_PAGE_SIZE;
      setRevealedFromByWs((rPrev) => ({ ...rPrev, [normCwd]: current }));
      return {
        ...prev,
        [normCwd]: current + SESSIONS_PAGE_SIZE,
      };
    });
  }, []);

  const showLessSessions = useCallback((normCwd: string) => {
    setVisibleCountByWs((prev) => {
      if ((prev[normCwd] ?? SESSIONS_PAGE_SIZE) <= SESSIONS_PAGE_SIZE) return prev;
      const next = { ...prev };
      delete next[normCwd];
      return next;
    });
    setRevealedFromByWs((prev) => {
      if (!(normCwd in prev)) return prev;
      const next = { ...prev };
      delete next[normCwd];
      return next;
    });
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

  const orderedWorkspaceSessions = useMemo(
    () => applySessionOrder(workspaceSessions, sessionOrder),
    [workspaceSessions, sessionOrder]
  );

  const sessionsByWs = useMemo(() => {
    const grouped = new Map<string, SessionSummary[]>();
    for (const s of orderedWorkspaceSessions) {
      const key = normalizeWorkspacePath(s.cwd);
      const list = grouped.get(key);
      if (list) list.push(s);
      else grouped.set(key, [s]);
    }
    return grouped;
  }, [orderedWorkspaceSessions]);

  // If an already-expanded workspace has its active session past the currently shown page
  // (e.g., opened via Command Palette), reveal enough pages to keep it visible without auto-expanding folded workspaces.
  useEffect(() => {
    if (!activeSessionId) return;
    for (const [wsKey, list] of sessionsByWs.entries()) {
      const idx = list.findIndex((s) => s.sessionId === activeSessionId);
      if (idx >= SESSIONS_PAGE_SIZE) {
        const needed = Math.ceil((idx + 1) / SESSIONS_PAGE_SIZE) * SESSIONS_PAGE_SIZE;
        setVisibleCountByWs((prev) =>
          (prev[wsKey] ?? SESSIONS_PAGE_SIZE) >= needed ? prev : { ...prev, [wsKey]: needed }
        );
        break;
      }
    }
  }, [activeSessionId, sessionsByWs]);

  const orderedStandaloneSessions = useMemo(
    () => applySessionOrder(standaloneSessions, sessionOrder),
    [standaloneSessions, sessionOrder]
  );

  const orderedStandaloneSessionIds = useMemo(
    () => orderedStandaloneSessions.map((s) => s.sessionId),
    [orderedStandaloneSessions]
  );

  const trimmedQuery = query.trim().toLowerCase();

  const workspaceEntries = useMemo(() => {
    const out: Array<{
      ws: string;
      norm: string;
      allSessions: SessionSummary[];
      matchedSessions: SessionSummary[];
    }> = [];
    for (const ws of workspaces) {
      const norm = normalizeWorkspacePath(ws);
      const allSessions = sessionsByWs.get(norm) ?? [];
      if (!trimmedQuery) {
        out.push({ ws, norm, allSessions, matchedSessions: allSessions });
        continue;
      }
      const wsMatches =
        workspaceName(ws).toLowerCase().includes(trimmedQuery) ||
        norm.toLowerCase().includes(trimmedQuery);
      const matchedSessions = allSessions.filter(
        (s) =>
          (s.title || 'Untitled session').toLowerCase().includes(trimmedQuery) ||
          (s.cwd || '').toLowerCase().includes(trimmedQuery)
      );
      if (wsMatches || matchedSessions.length > 0) {
        out.push({
          ws,
          norm,
          allSessions,
          matchedSessions: matchedSessions.length > 0 ? matchedSessions : allSessions,
        });
      }
    }
    return out;
  }, [workspaces, sessionsByWs, trimmedQuery]);

  const filteredStandaloneSessions = useMemo(() => {
    if (!trimmedQuery) return orderedStandaloneSessions;
    return orderedStandaloneSessions.filter(
      (s) => (s.title || 'New chat').toLowerCase().includes(trimmedQuery) || 'standalone'.includes(trimmedQuery)
    );
  }, [orderedStandaloneSessions, trimmedQuery]);

  const computeDropPosition = (e: React.DragEvent<HTMLElement>): DropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  };

  const handleItemDragStart = useCallback((
    kind: DragKind,
    id: string,
    e: React.DragEvent<HTMLElement>,
    workspaceKey?: string,
  ) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('input, textarea, form')) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    const source: DragSource = { kind, id, workspaceKey };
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

  const handleItemDragOver = useCallback((
    kind: DragKind,
    targetId: string,
    e: React.DragEvent<HTMLElement>,
    workspaceKey?: string,
  ) => {
    const source = dragSourceRef.current;
    if (!source || source.kind !== kind) return;
    if (kind === 'workspace-session' && source.workspaceKey !== workspaceKey) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (source.id === targetId) {
      setDropTarget((prev) => (prev ? null : prev));
      return;
    }
    const position = computeDropPosition(e);
    setDropTarget((prev) =>
      prev &&
      prev.kind === kind &&
      prev.id === targetId &&
      prev.position === position &&
      prev.workspaceKey === workspaceKey
        ? prev
        : { kind, id: targetId, position, workspaceKey }
    );
  }, []);

  const handleItemDragLeave = useCallback((kind: DragKind, targetId: string, e: React.DragEvent<HTMLElement>) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setDropTarget((prev) => (prev && prev.kind === kind && prev.id === targetId ? null : prev));
  }, []);

  const handleItemDrop = useCallback((
    kind: DragKind,
    targetId: string,
    e: React.DragEvent<HTMLElement>,
    workspaceKey?: string,
  ) => {
    let source = dragSourceRef.current;
    if (!source) {
      try {
        const raw = e.dataTransfer.getData('application/x-agy-reorder');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<DragSource>;
          if (parsed && typeof parsed.id === 'string' && parsed.kind === kind) {
            source = {
              kind,
              id: parsed.id,
              workspaceKey: typeof parsed.workspaceKey === 'string' ? parsed.workspaceKey : undefined,
            };
          }
        }
      } catch {
        // ignore invalid payload
      }
    }
    if (!source || source.kind !== kind || (kind === 'workspace-session' && source.workspaceKey !== workspaceKey)) {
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
      } else if (kind === 'workspace-session' && workspaceKey) {
        const bucketIds = (sessionsByWs.get(workspaceKey) ?? []).map((s) => s.sessionId);
        onReorderSessions?.(bucketIds, source.id, targetId, position);
      } else if (kind === 'standalone-session') {
        onReorderSessions?.(orderedStandaloneSessionIds, source.id, targetId, position);
      }
    }
    clearDragState();
  }, [clearDragState, dropTarget, onReorderSessions, onReorderWorkspaces, orderedStandaloneSessionIds, sessionsByWs]);

  const minute = Math.floor(Date.now() / 60_000);
  const renderSessionRow = useCallback((
    session: SessionSummary,
    isStandaloneRow: boolean,
    workspaceKey?: string,
    canReorderInBucket = false,
    revealDelayIndex?: number,
  ) => {
    const dragKind: DragKind = isStandaloneRow ? 'standalone-session' : 'workspace-session';
    const isActive = session.sessionId === activeSessionId;
    const isLoading = Boolean(pendingSessionId && session.sessionId === pendingSessionId);
    const isDeleting = Boolean(deletingSessions?.has(session.sessionId));
    const isConfirmingDelete = !isDeleting && confirmDeleteId === session.sessionId;
    const isRunning = runningSessions.has(session.sessionId);
    const isAwaitingApproval = Boolean(awaitingApprovalSessions?.has(session.sessionId));
    const isUnread = !isRunning && !isAwaitingApproval && Boolean(unreadSessions?.has(session.sessionId));
    const isForked = Boolean(session.forked);
    const isRenaming = !isDeleting && renamingId === session.sessionId;
    const canDrag =
      Boolean(onReorderSessions) &&
      !isRenaming &&
      !isConfirmingDelete &&
      !isDeleting &&
      canReorderInBucket;
    const isDragging = draggingItem?.kind === dragKind && draggingItem.id === session.sessionId;
    const dropPos =
      dropTarget?.kind === dragKind && dropTarget.id === session.sessionId ? dropTarget.position : undefined;
    const statusPrefix = isDeleting
      ? 'Deleting · '
      : isLoading
        ? 'Loading · '
        : isAwaitingApproval
          ? 'Awaiting approval · '
          : isRunning
            ? 'Running · '
            : isUnread
              ? 'Unread response · '
              : '';
    const locationLabel = isStandaloneRow ? tr('Standalone chat (isolated)', '独立对话（隔离）') : shortHome(session.cwd);
    const rowStyle =
      revealDelayIndex !== undefined
        ? ({ '--row-reveal-delay': `${Math.min(revealDelayIndex, 4) * 22}ms` } as React.CSSProperties)
        : undefined;
    return (
      <div
        key={session.sessionId}
        className="session-item"
        style={rowStyle}
        draggable={canDrag}
        data-session-id={session.sessionId}
        data-standalone={isStandaloneRow || undefined}
        data-nested={!isStandaloneRow || undefined}
        data-page-reveal={revealDelayIndex !== undefined ? 'true' : undefined}
        data-active={isActive && !pendingSessionId}
        data-loading={isLoading || undefined}
        data-deleting={isDeleting || undefined}
        data-confirm-delete={isConfirmingDelete || undefined}
        data-dragging={isDragging || undefined}
        data-drop-position={dropPos}
        aria-busy={isLoading || isDeleting || undefined}
        data-running={isRunning}
        data-awaiting-approval={isAwaitingApproval || undefined}
        data-unread={isUnread}
        data-forked={isForked || undefined}
        data-renaming={isRenaming || undefined}
        onDragStart={canDrag ? (e) => handleItemDragStart(dragKind, session.sessionId, e, workspaceKey) : undefined}
        onDragOver={(e) => handleItemDragOver(dragKind, session.sessionId, e, workspaceKey)}
        onDragLeave={(e) => handleItemDragLeave(dragKind, session.sessionId, e)}
        onDrop={(e) => handleItemDrop(dragKind, session.sessionId, e, workspaceKey)}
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
              placeholder={tr('Session name…', '会话名称…')}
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
                {isLoading || isDeleting ? <BrailleSpinner /> : isActive && !pendingSessionId ? '❯' : ''}
              </span>
              <span className="session-item-title">{session.title || (isStandaloneRow ? tr('New chat', '新对话') : tr('untitled', '未命名'))}</span>
            </button>
            <span className="session-item-meta">
              {isDeleting ? (
                <span className="session-deleting-tag" role="status" aria-label="Deleting session">
                  {tr('del…', '删除中…')}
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
                    {tr('del?', '确认?')}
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
                    {tr('no', '取消')}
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
                      title={tr('Rename session', '重命名会话')}
                      aria-label={`Rename ${session.title || 'session'}`}
                    >
                      <EditIcon />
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
                      title={tr('Delete session', '删除会话')}
                      aria-label={`Delete ${session.title || 'session'}`}
                    >
                      <CloseIcon />
                    </button>
                  )}
                  {isAwaitingApproval ? (
                    <span
                      className="session-approval-label"
                      role="status"
                      aria-label="Awaiting approval"
                      title={tr('Awaiting approval — action required', '等待批准 — 需要确认操作')}
                    >
                      <span className="session-approval-light" aria-hidden="true" />
                      <span>ask</span>
                    </span>
                  ) : isRunning ? (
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
                          title={tr('New unread response', '有未读回复')}
                        />
                      )}
                      <span className="session-item-time tabular">
                        {formatRelativeTimeLocalized(session.updatedAt, locale)}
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
  }, [activeSessionId, pendingSessionId, deletingSessions, confirmDeleteId, runningSessions, awaitingApprovalSessions, unreadSessions, renamingId, renameDraft, onSelectSession, onRenameSession, onDeleteSession, onReorderSessions, draggingItem, dropTarget, handleItemDragStart, handleItemDragOver, handleItemDragLeave, handleItemDrop, clearDragState, startRename, cancelRename, commitRename, minute, locale, tr]);

  const standaloneSessionRows = useMemo(
    () =>
      filteredStandaloneSessions.map((session) =>
        renderSessionRow(session, true, undefined, orderedStandaloneSessions.length > 1)
      ),
    [filteredStandaloneSessions, orderedStandaloneSessions.length, renderSessionRow]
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

  const getStandaloneHeight = useCallback(
    () => standalonePaneRef.current?.getBoundingClientRect().height ?? 160,
    []
  );

  const handleResizeStandalone = useCallback(
    (startSize: number, delta: number) => {
      if (!onResizeStandalone) return;
      const stageH = sidebarStageRef.current?.getBoundingClientRect().height ?? 720;
      const maxH = Math.min(PANEL_LIMITS.standalone.max, Math.max(120, stageH - 180));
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
          {theme === 'arasaka' && (
            <div className="arasaka-sidebar-brand">
              <span className="arasaka-wordmark">ARASAKA</span>
            </div>
          )}
          <div className="sidebar-action-row">
            <button
              type="button"
              className="sidebar-new-link"
              onClick={() => onNewStandaloneSession()}
              title={tr('New standalone chat in an isolated hidden folder', '在独立隔离目录中新建对话')}
            >
              <span>{tr('+ new chat', '+ 新建对话')}</span>
            </button>

            <button
              type="button"
              className="sidebar-add-ws-btn"
              onClick={() => void handlePickClick()}
              disabled={picking}
              title={tr('Add workspace folder via Finder (or click [cd] to type path)', '通过访达添加工作区文件夹（或点击 [cd] 输入路径）')}
            >
              <span>{picking ? '…' : tr('+ workspace', '+ 工作区')}</span>
            </button>
          </div>

          <div className="sidebar-search">
            <span style={{ color: 'var(--fg-dim)' }}>/</span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr('filter…', '筛选…')}
              aria-label="Filter sessions"
            />
          </div>
        </div>

        {/* Unified Workspaces + nested sessions tree */}
        <div
          className="sidebar-pane sidebar-workspaces-pane"
          data-open={workspacesOpen}
        >
          <div className="sidebar-section-head">
            <button
              type="button"
              className="sidebar-section-toggle"
              onClick={() => setWorkspacesOpen((v) => !v)}
              aria-expanded={workspacesOpen}
            >
              <ChevronIcon open={workspacesOpen} className="section-chevron-svg" />
              <span>{tr('workspaces', '工作区')}</span>
              <span className="sidebar-section-count tabular">({workspaces.length})</span>
            </button>

            <button
              type="button"
              className="sidebar-mini-action"
              data-active={addingPath}
              onClick={togglePathEntry}
              title={tr('Add workspace by typing a path', '输入路径以添加工作区')}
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
            <div ref={wsListRef} className="sidebar-list sidebar-ws-list sidebar-ws-tree">
              {workspaceEntries.length === 0 ? (
                <div className="sidebar-empty-hint">{tr('no matches', '无匹配项')}</div>
              ) : (
                workspaceEntries.map(({ ws, norm, allSessions, matchedSessions }) => {
                  const isActive = !isStandaloneActive && norm === normalizedActiveCwd;
                  const isPending = Boolean(pendingCwd) && norm === normalizeWorkspacePath(pendingCwd!);
                  const totalCount = allSessions.length;
                  const hasSessions = matchedSessions.length > 0;
                  const isExpanded = hasSessions && (Boolean(trimmedQuery) || expandedWorkspaces.has(norm));
                  const visibleLimit = visibleCountByWs[norm] ?? SESSIONS_PAGE_SIZE;
                  const visibleSessions = matchedSessions.slice(0, visibleLimit);
                  const remainingCount = Math.max(0, matchedSessions.length - visibleSessions.length);
                  const canShowLess = visibleLimit > SESSIONS_PAGE_SIZE && matchedSessions.length > SESSIONS_PAGE_SIZE;
                  const revealedFrom = revealedFromByWs[norm];
                  const hasActiveVisibleSession =
                    isExpanded &&
                    Boolean(activeSessionId) &&
                    !pendingSessionId &&
                    visibleSessions.some((s) => s.sessionId === activeSessionId);
                  const hasAwaitingApproval = allSessions.some((s) => awaitingApprovalSessions?.has(s.sessionId));
                  const hasVisibleAwaitingApproval =
                    isExpanded && visibleSessions.some((s) => awaitingApprovalSessions?.has(s.sessionId));
                  const showWsApprovalBeacon = hasAwaitingApproval && !hasVisibleAwaitingApproval;
                  const canDragWs = Boolean(onReorderWorkspaces) && workspaces.length > 1;
                  const isDraggingWs = draggingItem?.kind === 'workspace' && draggingItem.id === norm;
                  const dropPosWs =
                    dropTarget?.kind === 'workspace' && dropTarget.id === norm ? dropTarget.position : undefined;

                  return (
                    <div
                      key={ws}
                      className="ws-group"
                      data-workspace-path={ws}
                      data-active={isActive}
                      data-expanded={isExpanded}
                      data-has-active-child={hasActiveVisibleSession || undefined}
                    >
                      <div
                        className="ws-item"
                        draggable={canDragWs}
                        data-active={isActive}
                        data-expanded={isExpanded}
                        data-has-active-child={hasActiveVisibleSession || undefined}
                        data-awaiting-approval={hasAwaitingApproval || undefined}
                        data-empty={!hasSessions || undefined}
                        data-workspace-path={ws}
                        data-dragging={isDraggingWs || undefined}
                        data-drop-position={dropPosWs}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          if (hasSessions) toggleWorkspaceExpanded(norm);
                          else onSelectWorkspace(ws);
                        }}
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
                          aria-expanded={hasSessions ? isExpanded : undefined}
                          onClick={() => {
                            if (hasSessions) {
                              toggleWorkspaceExpanded(norm);
                            } else {
                              onSelectWorkspace(ws);
                            }
                          }}
                          title={shortHome(ws)}
                        >
                          <span className="ws-expand-chevron" aria-hidden="true">
                            {isPending ? (
                              <BrailleSpinner />
                            ) : hasSessions ? (
                              <ChevronIcon open={isExpanded} />
                            ) : (
                              <EmptyNodeIcon />
                            )}
                          </span>
                          <span className="ws-item-name">{workspaceName(ws)}</span>
                          {isPending && <span className="ws-item-pending">{tr('opening…', '打开中…')}</span>}
                          {showWsApprovalBeacon && (
                            <span
                              className="ws-approval-light"
                              role="status"
                              aria-label="Session awaiting approval"
                              title={tr('A session in this workspace is awaiting approval', '此工作区有会话正在等待批准')}
                            />
                          )}
                          {totalCount > 0 && <span className="ws-item-count tabular">{totalCount}</span>}
                        </button>

                        <span className="ws-item-tail">
                          <button
                            type="button"
                            className="ws-item-action"
                            onClick={(e) => {
                              e.stopPropagation();
                              expandWorkspace(norm);
                              onNewSession(ws);
                            }}
                            title={tr(`New session in ${workspaceName(ws)}`, `在 ${workspaceName(ws)} 中新建会话`)}
                            aria-label={`New session in ${workspaceName(ws)}`}
                          >
                            <PlusIcon />
                          </button>
                          {workspaces.length > 1 && (
                            <button
                              type="button"
                              className="ws-item-action ws-item-remove"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveWorkspace(ws);
                              }}
                              title={tr(`Unpin ${workspaceName(ws)} from sidebar`, `从侧栏移除 ${workspaceName(ws)}`)}
                              aria-label={`Remove ${workspaceName(ws)}`}
                            >
                              <CloseIcon />
                            </button>
                          )}
                        </span>
                      </div>

                      {hasSessions && (
                        <FoldBody open={isExpanded} className="ws-fold" openMs={215} closeMs={160}>
                          <div className="ws-sessions-wrap">
                            <span className="ws-tree-rail" aria-hidden="true" />
                            <div
                              className="ws-sessions-list sidebar-workspace-sessions-list"
                              data-workspace-path={ws}
                            >
                              {visibleSessions.map((session, idx) =>
                                renderSessionRow(
                                  session,
                                  false,
                                  norm,
                                  allSessions.length > 1,
                                  revealedFrom !== undefined && idx >= revealedFrom ? idx - revealedFrom : undefined,
                                )
                              )}
                              {(remainingCount > 0 || canShowLess) && (
                                <div className="ws-sessions-more-row">
                                  {remainingCount > 0 && (
                                    <button
                                      type="button"
                                      className="ws-show-more-btn"
                                      onClick={() => showMoreSessions(norm)}
                                    >
                                      <MoreChevronIcon />
                                      <span>{tr('Show more', '展开更多')}</span>
                                      <span className="ws-show-more-count tabular">+{remainingCount}</span>
                                    </button>
                                  )}
                                  {canShowLess && (
                                    <button
                                      type="button"
                                      className="ws-show-less-btn"
                                      onClick={() => showLessSessions(norm)}
                                    >
                                      <MoreChevronIcon up />
                                      <span>{tr('Show less', '收起')}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </FoldBody>
                      )}
                    </div>
                  );
                })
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
              <ChevronIcon open={standaloneOpen} className="section-chevron-svg" />
              <span>{tr('standalone', '独立对话')}</span>
              <span className="sidebar-section-count tabular">({standaloneSessions.length})</span>
              {!standaloneOpen &&
                standaloneSessions.some((s) => awaitingApprovalSessions?.has(s.sessionId)) && (
                  <span
                    className="ws-approval-light"
                    role="status"
                    aria-label="Standalone chat awaiting approval"
                    title={tr('A standalone chat is awaiting approval', '有独立对话正在等待批准')}
                  />
                )}
            </button>

            <button
              type="button"
              className="sidebar-mini-action"
              onClick={() => {
                setStandaloneOpen(true);
                onNewStandaloneSession();
              }}
              title={tr('New isolated standalone chat', '新建隔离的独立对话')}
              aria-label="New standalone chat"
            >
              [+]
            </button>
          </div>

          {standaloneOpen && (
            <div className="sidebar-list sidebar-standalone-list">
              {filteredStandaloneSessions.length === 0 ? (
                <div className="sidebar-empty-hint">
                  {trimmedQuery
                    ? tr('no matching standalone chats', '无匹配的独立对话')
                    : tr('no standalone chats yet', '暂无独立对话')}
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
            title={tr('Open Antigravity Settings (⌘,)', '打开 Antigravity 设置 (⌘,)')}
          >
            <span>{tr('settings', '设置')}</span>
            <span className="sidebar-settings-hint">⌘,</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
