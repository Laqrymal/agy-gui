import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePresence } from '../hooks/usePresence';
import type {
  SwarmBoardPost,
  SwarmMemberInfo,
  SwarmMemberState,
  SwarmSnapshot,
} from '../types/acp';
import { PaneLock } from './AmbientFx';
import { ChatImageContext } from './ChatImage';
import { ImageLightbox, type Picture } from './ImageLightbox';
import { MessageMarkdown } from './MessageBlock';
import { useI18n } from '../i18n';

const WORKER_TONES = [
  'var(--ansi-cyan)',
  'var(--ansi-green)',
  'var(--ansi-violet)',
  'var(--ansi-orange)',
  'var(--ansi-blue)',
];

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function memberAccentColor(name: string, role?: string): string {
  if (role === 'coordinator' || name === 'coordinator') {
    return 'var(--accent)';
  }
  return WORKER_TONES[hashName(name) % WORKER_TONES.length];
}

export function stateGlyph(state: SwarmMemberState): string {
  switch (state) {
    case 'working':
      return '◉';
    case 'waiting':
      return '◎';
    case 'killed':
      return '×';
    default:
      return '○';
  }
}

export function formatPostClock(time: string): string {
  const trimmed = (time || '').trim();
  if (!trimmed) return '';
  const match = /(\d{2}:\d{2}:\d{2})/.exec(trimmed);
  if (match) return match[1];
  return trimmed.slice(-8);
}

export function formatShortModel(model: string): string {
  if (!model) return '';
  return model
    .replace(/^gemini-/i, '')
    .replace(/^claude-/i, '')
    .replace(/-preview$/i, '');
}

export function compactPostPreview(text: string, maxLen = 120): string {
  const cleaned = (text || '')
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[#*_>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function formatSwarmCounts(swarm: SwarmSnapshot): string {
  const parts: string[] = [];
  if (swarm.counts.working > 0) parts.push(`${swarm.counts.working} working`);
  if (swarm.counts.waiting > 0) parts.push(`${swarm.counts.waiting} waiting`);
  if (swarm.counts.stopped > 0) parts.push(`${swarm.counts.stopped} stopped`);
  if (swarm.counts.killed > 0) parts.push(`${swarm.counts.killed} killed`);
  if (parts.length === 0) parts.push(`${swarm.members.length} members`);
  return parts.join(' · ');
}

export function isSwarmActive(swarm: SwarmSnapshot | null): boolean {
  if (!swarm) return false;
  const workers = swarm.members.filter(
    (m) => m.role !== 'coordinator' && m.name !== 'coordinator'
  );
  if (workers.length > 0) {
    return workers.some((w) => w.state === 'working' || w.state === 'waiting');
  }
  return swarm.members.some((m) => m.state === 'working');
}

export function aliveWorkerCount(swarm: SwarmSnapshot): number {
  return swarm.members.filter(
    (m) =>
      m.role !== 'coordinator' &&
      m.name !== 'coordinator' &&
      (m.state === 'working' || m.state === 'waiting')
  ).length;
}

/* ============================================================================
   1. Compact Live Swarm Status Strip (docked above InputDock)
   ============================================================================ */

interface SwarmStatusStripProps {
  swarm: SwarmSnapshot;
  inspectorTabActive: boolean;
  onToggleSidePanel: () => void;
  onOpenBoard: (focusSeq?: number) => void;
}

export const SwarmStatusStrip: React.FC<SwarmStatusStripProps> = ({
  swarm,
  inspectorTabActive,
  onToggleSidePanel,
  onOpenBoard,
}) => {
  const { tr } = useI18n();
  const latestPost = swarm.posts.length > 0 ? swarm.posts[swarm.posts.length - 1] : null;
  const workingMembers = useMemo(
    () => swarm.members.filter((m) => m.state === 'working'),
    [swarm.members]
  );
  const title = swarm.title || swarm.plan?.goalTitle || tr('active swarm', '实时蜂群');

  return (
    <div
      className="swarm-status-strip tabular"
      role="region"
      aria-label="Live swarm status"
      data-working={swarm.counts.working > 0 ? 'true' : 'false'}
    >
      <div className="swarm-strip-left">
        <span
          className="swarm-live-dot"
          data-active={swarm.counts.working > 0 ? 'true' : 'false'}
          aria-hidden="true"
        />
        <span className="swarm-strip-tag">[SWARM]</span>
        <span className="swarm-strip-title" title={title}>
          {title}
        </span>
        <span className="swarm-strip-sep" aria-hidden="true">·</span>
        <span className="swarm-strip-counts">
          <span
            className="swarm-count-working"
            data-nonzero={swarm.counts.working > 0 ? 'true' : 'false'}
          >
            {tr(`${swarm.counts.working} working`, `${swarm.counts.working} 工作中`)}
          </span>
          <span className="swarm-strip-dot" aria-hidden="true">·</span>
          <span className="swarm-count-waiting">{tr(`${swarm.counts.waiting} waiting`, `${swarm.counts.waiting} 等待中`)}</span>
          {swarm.counts.totalPosts > 0 && (
            <>
              <span className="swarm-strip-dot" aria-hidden="true">·</span>
              <span className="swarm-count-posts">{tr(`${swarm.counts.totalPosts} posts`, `${swarm.counts.totalPosts} 条消息`)}</span>
            </>
          )}
        </span>
      </div>

      {latestPost ? (
        <button
          type="button"
          className="swarm-strip-latest"
          onClick={() => onOpenBoard(latestPost.seq)}
          title={`Open post #${latestPost.seq} by @${latestPost.agent}`}
        >
          <span className="swarm-post-seq">#{latestPost.seq}</span>
          <span
            className="swarm-post-author"
            style={{ color: memberAccentColor(latestPost.agent) }}
          >
            @{latestPost.agent}
          </span>
          <span className="swarm-strip-preview">
            {compactPostPreview(latestPost.text, 96)}
          </span>
        </button>
      ) : workingMembers.length > 0 ? (
        <div className="swarm-strip-latest swarm-strip-latest-static">
          <span className="swarm-strip-preview">
            {tr('active:', '运行中:')} {workingMembers.map((m) => `@${m.name}`).join(', ')}
          </span>
        </div>
      ) : (
        <div className="swarm-strip-latest swarm-strip-latest-static">
          <span className="swarm-strip-preview">{tr('board ready — waiting for posts', '消息板已就绪 — 等待成员发言')}</span>
        </div>
      )}

      <div className="swarm-strip-actions">
        <button
          type="button"
          className="quiet-link swarm-strip-btn"
          data-active={inspectorTabActive}
          onClick={onToggleSidePanel}
          title={tr('Toggle side-by-side Swarm inspector panel', '切换右侧 Swarm 面板')}
        >
          {tr('[panel]', '[侧栏]')}
        </button>
        <button
          type="button"
          className="quiet-link swarm-strip-btn swarm-strip-btn-primary"
          onClick={() => onOpenBoard()}
          title={tr('Open full-screen live Swarm Board (⌥S)', '打开全屏实时 Swarm 面板 (⌥S)')}
        >
          {tr('[board ⌥S]', '[面板 ⌥S]')}
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
   2. Side-by-side Swarm Inspector Panel (inside InspectorDrawer)
   ============================================================================ */

interface SwarmSidePanelProps {
  swarm: SwarmSnapshot | null;
  activeSessionId: string | null;
  onOpenBoard: (focusSeq?: number) => void;
  onOpenMember?: (member: SwarmMemberInfo) => void;
}

export const SwarmSidePanel: React.FC<SwarmSidePanelProps> = ({
  swarm,
  activeSessionId,
  onOpenBoard,
  onOpenMember,
}) => {
  const { tr } = useI18n();
  const [filterMember, setFilterMember] = useState<string | null>(null);

  useEffect(() => {
    if (!swarm || !filterMember) return;
    if (!swarm.members.some((m) => m.name === filterMember)) {
      setFilterMember(null);
    }
  }, [swarm, filterMember]);

  const memberStateByName = useMemo(() => {
    const map = new Map<string, SwarmMemberInfo>();
    if (swarm) {
      for (const m of swarm.members) map.set(m.name, m);
    }
    return map;
  }, [swarm]);

  const recentPosts = useMemo(() => {
    if (!swarm) return [];
    const list = filterMember
      ? swarm.posts.filter(
          (p) => p.agent === filterMember || p.mentions.includes(filterMember)
        )
      : swarm.posts;
    return [...list].reverse().slice(0, 30);
  }, [swarm, filterMember]);

  if (!swarm) {
    return (
      <div className="swarm-side-empty">
        <div className="swarm-side-empty-title">{tr('── NO ACTIVE SWARM', '── 暂无活跃蜂群')}</div>
        <div className="swarm-side-empty-body">
          {tr('Start a swarm in this session with ', '在此会话中使用 ')}<code>/swarm &lt;goal&gt;</code>
          {tr('. When active, live worker status, plan threads, and board posts appear here automatically.', ' 启动蜂群协作。运行期间成员状态、计划线程与消息板会自动显示在此处。')}
        </div>
      </div>
    );
  }

  const title = swarm.title || swarm.plan?.goalTitle || tr('Active Swarm', '活跃蜂群');
  const active = isSwarmActive(swarm);

  return (
    <div className="swarm-side-panel tabular">
      <div className="swarm-side-head">
        <div className="swarm-side-title-row">
          <span
            className="swarm-live-dot"
            data-active={swarm.counts.working > 0 ? 'true' : 'false'}
            aria-hidden="true"
          />
          <span className="swarm-side-title" title={title}>
            {title}
          </span>
          {!active && <span className="swarm-ended-tag">{tr('ended', '已结束')}</span>}
          <button
            type="button"
            className="quiet-link swarm-side-expand-btn"
            onClick={() => onOpenBoard()}
            title={tr('Open full-screen 3-pane Swarm Board (⌥S)', '打开全屏三栏 Swarm 面板 (⌥S)')}
          >
            {tr('[board ⌥S]', '[面板 ⌥S]')}
          </button>
        </div>
        <div className="swarm-side-summary">
          <span>{formatSwarmCounts(swarm)}</span>
          <span>·</span>
          <span>{tr(`${swarm.counts.totalPosts} posts`, `${swarm.counts.totalPosts} 条消息`)}</span>
        </div>
      </div>

      {swarm.plan && (swarm.plan.goalLine || swarm.plan.threads.length > 0) && (
        <div className="swarm-side-section swarm-side-plan">
          <div className="swarm-side-section-head">{tr('── PLAN', '── 计划')}</div>
          {swarm.plan.goalLine && (
            <div className="swarm-side-goal">{swarm.plan.goalLine}</div>
          )}
          {swarm.plan.threads.length > 0 && (
            <div className="swarm-side-threads">
              {swarm.plan.threads.map((thread) => (
                <div key={thread.id} className="swarm-thread-mini">
                  <div className="swarm-thread-mini-title">{thread.title}</div>
                  {thread.goal && (
                    <div className="swarm-thread-mini-goal">{thread.goal}</div>
                  )}
                  {thread.tasks.length > 0 && (
                    <div className="swarm-thread-chips">
                      {thread.tasks.map((memberName) => {
                        const info = memberStateByName.get(memberName);
                        const state: SwarmMemberState = info?.state ?? 'stopped';
                        return (
                          <button
                            key={memberName}
                            type="button"
                            className="swarm-member-chip"
                            data-state={state}
                            data-selected={filterMember === memberName}
                            onClick={() =>
                              setFilterMember((cur) => (cur === memberName ? null : memberName))
                            }
                            title={`Filter posts by @${memberName} (${state})`}
                          >
                            <span>{stateGlyph(state)}</span>
                            <span>@{memberName}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="swarm-side-section">
        <div className="swarm-side-section-head">
          <span>{tr(`── ROSTER (${swarm.members.length})`, `── 成员 (${swarm.members.length})`)}</span>
          {filterMember && (
            <button
              type="button"
              className="quiet-link swarm-filter-clear"
              onClick={() => setFilterMember(null)}
            >
              {tr('[all]', '[全部]')}
            </button>
          )}
        </div>
        <div className="swarm-side-roster">
          {swarm.members.map((member) => {
            const selected = filterMember === member.name;
            const canOpen =
              Boolean(onOpenMember && member.conversationId) &&
              member.conversationId !== activeSessionId;
            return (
              <div
                key={member.name}
                className="swarm-side-member"
                data-state={member.state}
                data-selected={selected}
              >
                <button
                  type="button"
                  className="swarm-side-member-main"
                  onClick={() =>
                    setFilterMember((cur) => (cur === member.name ? null : member.name))
                  }
                  title={
                    member.task
                      ? `${member.name} (${member.state}) — ${member.task}`
                      : `Filter posts by @${member.name}`
                  }
                >
                  <div className="swarm-side-member-top">
                    <span className="swarm-state-glyph" data-state={member.state}>
                      {stateGlyph(member.state)}
                    </span>
                    <span
                      className="swarm-member-name"
                      style={{ color: memberAccentColor(member.name, member.role) }}
                    >
                      @{member.name}
                    </span>
                    <span className="swarm-state-pill" data-state={member.state}>
                      {member.state}
                    </span>
                  </div>
                  <div className="swarm-side-member-meta">
                    {member.model && <span>{formatShortModel(member.model)}</span>}
                    {member.workspaceMode && member.workspaceMode !== 'inherit' && (
                      <span>· {member.workspaceMode}</span>
                    )}
                  </div>
                  {member.task && (
                    <div className="swarm-side-member-task">{member.task}</div>
                  )}
                </button>
                {canOpen && (
                  <button
                    type="button"
                    className="quiet-link swarm-open-member-btn"
                    onClick={() => onOpenMember?.(member)}
                    title={`Open @${member.name} conversation`}
                    aria-label={`Open ${member.name} conversation`}
                  >
                    ↗
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="swarm-side-section swarm-side-posts-section">
        <div className="swarm-side-section-head">
          <span>
            {tr('── BOARD', '── 消息板')} ({recentPosts.length}
            {filterMember ? ` · @${filterMember}` : ''})
          </span>
        </div>
        {recentPosts.length === 0 ? (
          <div className="swarm-side-empty-posts">{tr('No matching board posts yet.', '暂无匹配的消息。')}</div>
        ) : (
          <div className="swarm-side-posts">
            {recentPosts.map((post) => (
              <button
                key={post.seq}
                type="button"
                className="swarm-side-post"
                data-kind={post.kind}
                onClick={() => onOpenBoard(post.seq)}
                title="Open full post in Swarm Board"
              >
                <div className="swarm-side-post-head">
                  <span className="swarm-post-seq">#{post.seq}</span>
                  <span
                    className="swarm-post-author"
                    style={{ color: memberAccentColor(post.agent) }}
                  >
                    @{post.agent}
                  </span>
                  {post.kind === 'brief' && (
                    <span className="swarm-kind-tag">brief</span>
                  )}
                  <span className="swarm-post-clock">{formatPostClock(post.time)}</span>
                </div>
                <div className="swarm-side-post-preview">
                  {compactPostPreview(post.text, 130)}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
   3. Full-Screen 3-Pane Live Swarm Board Modal
   ============================================================================ */

interface SwarmBoardModalProps {
  open: boolean;
  swarm: SwarmSnapshot | null;
  activeSessionId: string | null;
  initialPostSeq?: number | null;
  cwd?: string;
  onPreviewImage?: (image: HTMLImageElement) => void;
  onClose: () => void;
  onOpenMember?: (member: SwarmMemberInfo) => void;
}

export const SwarmBoardModal: React.FC<SwarmBoardModalProps> = ({
  open,
  swarm,
  activeSessionId,
  initialPostSeq = null,
  cwd,
  onPreviewImage,
  onClose,
  onOpenMember,
}) => {
  const { tr } = useI18n();
  const presence = usePresence(open && Boolean(swarm), 140);
  const [filterMember, setFilterMember] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | 'post' | 'brief'>('all');
  const [followNewest, setFollowNewest] = useState(true);
  const [planExpanded, setPlanExpanded] = useState(true);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [copiedSeq, setCopiedSeq] = useState<number | null>(null);
  const [previewPicture, setPreviewPicture] = useState<Picture | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const feedListRef = useRef<HTMLDivElement | null>(null);
  const lastNewestSeqRef = useRef<number>(0);
  const pendingInitialSeqRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const onPreviewImageRef = useRef(onPreviewImage);
  onPreviewImageRef.current = onPreviewImage;

  const memberPostCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!swarm) return counts;
    for (const post of swarm.posts) {
      counts.set(post.agent, (counts.get(post.agent) || 0) + 1);
    }
    return counts;
  }, [swarm]);

  const memberStateByName = useMemo(() => {
    const map = new Map<string, SwarmMemberInfo>();
    if (swarm) {
      for (const m of swarm.members) map.set(m.name, m);
    }
    return map;
  }, [swarm]);

  const filteredPosts = useMemo<SwarmBoardPost[]>(() => {
    if (!swarm) return [];
    return swarm.posts.filter((post) => {
      if (filterMember && post.agent !== filterMember && !post.mentions.includes(filterMember)) {
        return false;
      }
      if (kindFilter === 'brief' && post.kind !== 'brief') return false;
      if (kindFilter === 'post' && post.kind === 'brief') return false;
      return true;
    });
  }, [swarm, filterMember, kindFilter]);

  // Move focus into the modal on open and restore previous focus on close.
  useEffect(() => {
    if (open && swarm) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      window.requestAnimationFrame(() => {
        modalRef.current?.focus({ preventScroll: true });
      });
    } else {
      setPreviewPicture(null);
      pendingInitialSeqRef.current = null;
      if (previousFocusRef.current) {
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (prev.isConnected) {
          prev.focus({ preventScroll: true });
        }
      }
    }
  }, [open, Boolean(swarm)]);

  // Cleanup copy indicator timer on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const resolvedCwd = useMemo(() => {
    if (cwd) return cwd;
    if (typeof document !== 'undefined') {
      return document.querySelector('.transcript-scroll')?.getAttribute('data-workspace-path') || '';
    }
    return '';
  }, [cwd, open, activeSessionId]);

  const imageContext = useMemo(
    () => ({
      cwd: resolvedCwd,
      preview: (image: HTMLImageElement) => {
        if (onPreviewImageRef.current) {
          onPreviewImageRef.current(image);
        } else {
          setPreviewPicture({
            url: image.currentSrc || image.src,
            name: image.alt || 'Image',
          });
        }
      },
    }),
    [resolvedCwd]
  );

  // Reset focus/filter atomically when opened with a specific post sequence
  useEffect(() => {
    if (!open || !swarm) return;
    if (initialPostSeq !== null && initialPostSeq !== undefined) {
      pendingInitialSeqRef.current = initialPostSeq;
      setFilterMember(null);
      setKindFilter('all');
      setSelectedSeq(initialPostSeq);
      const newest = swarm.posts[swarm.posts.length - 1]?.seq ?? 0;
      setFollowNewest(initialPostSeq >= newest);
      lastNewestSeqRef.current = newest;
    } else if (swarm.posts.length > 0) {
      pendingInitialSeqRef.current = null;
      const newest = swarm.posts[swarm.posts.length - 1].seq;
      setSelectedSeq((prev) => (prev === null || followNewest ? newest : prev));
    }
  }, [open, initialPostSeq, swarm?.swarmId]);

  // Clear invalid member filter if swarm changed
  useEffect(() => {
    if (!swarm || !filterMember) return;
    if (!swarm.members.some((m) => m.name === filterMember)) {
      setFilterMember(null);
    }
  }, [swarm, filterMember]);

  // Auto-follow newest post when new posts arrive (deferring until initialPostSeq filter reset commits)
  useEffect(() => {
    if (!open || !swarm) return;
    if (pendingInitialSeqRef.current !== null) {
      if (filterMember !== null || kindFilter !== 'all') {
        return;
      }
      const targetSeq = pendingInitialSeqRef.current;
      pendingInitialSeqRef.current = null;
      if (filteredPosts.length === 0) {
        setSelectedSeq(null);
        return;
      }
      const newestSeq = filteredPosts[filteredPosts.length - 1].seq;
      lastNewestSeqRef.current = newestSeq;
      const exists = filteredPosts.some((p) => p.seq === targetSeq);
      const resolved = exists ? targetSeq : newestSeq;
      setSelectedSeq(resolved);
      window.requestAnimationFrame(() => {
        const row = feedListRef.current?.querySelector<HTMLElement>(
          `[data-post-seq="${resolved}"]`
        );
        row?.scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    if (filteredPosts.length === 0) {
      setSelectedSeq(null);
      return;
    }
    const newestSeq = filteredPosts[filteredPosts.length - 1].seq;
    const hasCurrent = selectedSeq !== null && filteredPosts.some((p) => p.seq === selectedSeq);

    if (!hasCurrent || (followNewest && newestSeq !== lastNewestSeqRef.current)) {
      setSelectedSeq(newestSeq);
      if (feedListRef.current) {
        feedListRef.current.scrollTop = feedListRef.current.scrollHeight;
      }
    }
    lastNewestSeqRef.current = newestSeq;
  }, [open, swarm, filteredPosts, followNewest, selectedSeq, filterMember, kindFilter]);

  const selectedIndex = useMemo(() => {
    if (filteredPosts.length === 0) return -1;
    if (selectedSeq === null) return filteredPosts.length - 1;
    const idx = filteredPosts.findIndex((p) => p.seq === selectedSeq);
    return idx >= 0 ? idx : filteredPosts.length - 1;
  }, [filteredPosts, selectedSeq]);

  const selectedPost = selectedIndex >= 0 ? filteredPosts[selectedIndex] : null;

  const selectByIndex = useCallback(
    (idx: number) => {
      if (filteredPosts.length === 0) return;
      const clamped = Math.max(0, Math.min(filteredPosts.length - 1, idx));
      const nextPost = filteredPosts[clamped];
      setSelectedSeq(nextPost.seq);
      setFollowNewest(clamped === filteredPosts.length - 1);
      const row = feedListRef.current?.querySelector<HTMLElement>(
        `[data-post-seq="${nextPost.seq}"]`
      );
      row?.scrollIntoView({ block: 'nearest' });
    },
    [filteredPosts]
  );

  const toggleFollowNewest = useCallback(() => {
    const next = !followNewest;
    setFollowNewest(next);
    if (next && filteredPosts.length > 0) {
      setSelectedSeq(filteredPosts[filteredPosts.length - 1].seq);
    }
  }, [followNewest, filteredPosts]);

  // Keyboard navigation while board is open
  useEffect(() => {
    if (!open || !swarm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (previewPicture) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || active === modalRef.current || !modalRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || !modalRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'ArrowDown' || e.key === ']') {
        e.preventDefault();
        selectByIndex(selectedIndex + 1);
      } else if (e.key === 'k' || e.key === 'ArrowUp' || e.key === '[') {
        e.preventDefault();
        selectByIndex(selectedIndex - 1);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFollowNewest();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, swarm, previewPicture, onClose, selectedIndex, selectByIndex, toggleFollowNewest]);

  const handleCopyPost = useCallback((post: SwarmBoardPost) => {
    void navigator.clipboard
      ?.writeText(post.text)
      .then(() => {
        setCopiedSeq(post.seq);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedSeq((cur) => (cur === post.seq ? null : cur));
        }, 1500);
      })
      .catch(() => {});
  }, []);

  if (!presence.mounted || !swarm) return null;

  const title = swarm.title || swarm.plan?.goalTitle || 'Active Swarm';
  const active = isSwarmActive(swarm);
  const hasPlan = Boolean(
    swarm.plan &&
      (swarm.plan.goalTitle || swarm.plan.goalLine || swarm.plan.threads.length > 0)
  );

  return (
    <div
      className="swarm-board-backdrop"
      data-presence={presence.phase}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Live Swarm Board"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="swarm-board-modal tty-popup tabular"
        data-presence={presence.phase}
        onClick={(e) => e.stopPropagation()}
      >
        <PaneLock />

        <div className="swarm-board-header">
          <div className="swarm-board-header-left">
            <span
              className="swarm-live-dot"
              data-active={swarm.counts.working > 0 ? 'true' : 'false'}
              aria-hidden="true"
            />
            <span className="swarm-board-badge">[SWARM BOARD]</span>
            <span className="swarm-board-title" title={title}>
              {title}
            </span>
            {!active && <span className="swarm-ended-tag">{tr('ended', '已结束')}</span>}
          </div>

          <div className="swarm-board-header-right">
            <span className="swarm-board-stats">
              <span
                className="swarm-count-working"
                data-nonzero={swarm.counts.working > 0 ? 'true' : 'false'}
              >
                {tr(`${swarm.counts.working} working`, `${swarm.counts.working} 工作中`)}
              </span>
              <span className="swarm-strip-dot">·</span>
              <span className="swarm-count-waiting">{tr(`${swarm.counts.waiting} waiting`, `${swarm.counts.waiting} 等待中`)}</span>
              {swarm.counts.killed > 0 && (
                <>
                  <span className="swarm-strip-dot">·</span>
                  <span className="swarm-count-killed">{tr(`${swarm.counts.killed} killed`, `${swarm.counts.killed} 已终止`)}</span>
                </>
              )}
              <span className="swarm-strip-dot">·</span>
              <span>{tr(`${swarm.counts.totalPosts} posts`, `${swarm.counts.totalPosts} 条消息`)}</span>
            </span>

            {hasPlan && (
              <button
                type="button"
                className="quiet-link swarm-header-btn"
                data-active={planExpanded}
                onClick={() => setPlanExpanded((v) => !v)}
                title={tr('Toggle plan and threads overview', '展开 / 收起计划与线程概览')}
              >
                {tr('[plan]', '[计划]')}
              </button>
            )}

            <button
              type="button"
              className="quiet-link swarm-header-btn"
              data-active={followNewest}
              onClick={toggleFollowNewest}
              title={tr('Auto-follow newest board posts (f)', '自动跟随最新消息 (f)')}
            >
              {tr(`[follow ${followNewest ? 'on' : 'off'}]`, `[跟随: ${followNewest ? '开' : '关'}]`)}
            </button>

            <button
              type="button"
              className="quiet-link swarm-header-btn"
              onClick={onClose}
              aria-label="Close Swarm Board"
            >
              [×] Esc
            </button>
          </div>
        </div>

        {hasPlan && planExpanded && swarm.plan && (
          <div className="swarm-board-plan">
            <div className="swarm-board-plan-goal">
              <span className="swarm-plan-kicker">GOAL</span>
              <span className="swarm-plan-text">
                {swarm.plan.goalLine || swarm.plan.goalTitle}
              </span>
            </div>
            {swarm.plan.threads.length > 0 && (
              <div className="swarm-board-threads">
                {swarm.plan.threads.map((thread) => (
                  <div key={thread.id} className="swarm-board-thread-card">
                    <div className="swarm-board-thread-head">{thread.title}</div>
                    {thread.goal && (
                      <div className="swarm-board-thread-goal">{thread.goal}</div>
                    )}
                    {thread.tasks.length > 0 && (
                      <div className="swarm-thread-chips">
                        {thread.tasks.map((memberName) => {
                          const info = memberStateByName.get(memberName);
                          const state: SwarmMemberState = info?.state ?? 'stopped';
                          return (
                            <button
                              key={memberName}
                              type="button"
                              className="swarm-member-chip"
                              data-state={state}
                              data-selected={filterMember === memberName}
                              onClick={() =>
                                setFilterMember((cur) => (cur === memberName ? null : memberName))
                              }
                            >
                              <span>{stateGlyph(state)}</span>
                              <span>@{memberName}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="swarm-board-panes">
          {/* Pane 1: Roster */}
          <section className="swarm-pane swarm-pane-roster" aria-label="Swarm roster">
            <div className="swarm-pane-head">
              <span>{tr(`ROSTER (${swarm.members.length})`, `成员 (${swarm.members.length})`)}</span>
              {filterMember && (
                <button
                  type="button"
                  className="quiet-link swarm-filter-clear"
                  onClick={() => setFilterMember(null)}
                >
                  {tr('[clear]', '[清除]')}
                </button>
              )}
            </div>
            <div className="swarm-pane-scroll">
              <button
                type="button"
                className="swarm-roster-all"
                data-selected={filterMember === null}
                onClick={() => setFilterMember(null)}
              >
                <span>{tr('all members', '全部成员')}</span>
                <span className="swarm-roster-count">{swarm.counts.totalPosts}</span>
              </button>

              {swarm.members.map((member) => {
                const selected = filterMember === member.name;
                const postCount = memberPostCounts.get(member.name) || 0;
                const canOpen =
                  Boolean(onOpenMember && member.conversationId) &&
                  member.conversationId !== activeSessionId;
                return (
                  <div
                    key={member.name}
                    className="swarm-roster-item"
                    data-state={member.state}
                    data-selected={selected}
                  >
                    <button
                      type="button"
                      className="swarm-roster-item-main"
                      onClick={() =>
                        setFilterMember((cur) => (cur === member.name ? null : member.name))
                      }
                    >
                      <div className="swarm-roster-top">
                        <span className="swarm-state-glyph" data-state={member.state}>
                          {stateGlyph(member.state)}
                        </span>
                        <span
                          className="swarm-member-name"
                          style={{ color: memberAccentColor(member.name, member.role) }}
                        >
                          @{member.name}
                        </span>
                        <span className="swarm-state-pill" data-state={member.state}>
                          {member.state}
                        </span>
                      </div>
                      <div className="swarm-roster-meta">
                        <span>{formatShortModel(member.model) || member.role}</span>
                        {member.workspaceMode && member.workspaceMode !== 'inherit' && (
                          <span>· {member.workspaceMode}</span>
                        )}
                        <span className="swarm-roster-count">{postCount}</span>
                      </div>
                      {member.task && (
                        <div className="swarm-roster-task" title={member.task}>
                          {member.task}
                        </div>
                      )}
                    </button>
                    {canOpen && (
                      <button
                        type="button"
                        className="quiet-link swarm-open-member-btn"
                        onClick={() => onOpenMember?.(member)}
                        title={`Open @${member.name} conversation`}
                        aria-label={`Open ${member.name} conversation`}
                      >
                        ↗
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Pane 2: Board Posts Feed */}
          <section className="swarm-pane swarm-pane-feed" aria-label="Swarm board posts">
            <div className="swarm-pane-head">
              <span>
                {tr('POSTS', '消息')} ({filteredPosts.length}
                {filterMember ? ` · @${filterMember}` : ''})
              </span>
              <div className="swarm-kind-tabs">
                {(['all', 'post', 'brief'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="quiet-link swarm-kind-btn"
                    data-active={kindFilter === k}
                    onClick={() => setKindFilter(k)}
                  >
                    {k === 'all' ? tr('all', '全部') : k === 'post' ? tr('post', '发言') : tr('brief', '任务书')}
                  </button>
                ))}
              </div>
            </div>
            <div className="swarm-pane-scroll" ref={feedListRef}>
              {filteredPosts.length === 0 ? (
                <div className="swarm-pane-empty">
                  {filterMember
                    ? tr(`No board posts from or mentioning @${filterMember}.`, `暂无来自或提及 @${filterMember} 的消息。`)
                    : tr('No board posts yet.', '暂无消息板内容。')}
                </div>
              ) : (
                filteredPosts.map((post, idx) => {
                  const active = selectedPost?.seq === post.seq;
                  return (
                    <button
                      key={post.seq}
                      type="button"
                      className="swarm-feed-row"
                      data-post-seq={post.seq}
                      data-selected={active}
                      data-kind={post.kind}
                      onClick={() => selectByIndex(idx)}
                    >
                      <div className="swarm-feed-row-head">
                        <span className="swarm-post-seq">#{post.seq}</span>
                        <span
                          className="swarm-post-author"
                          style={{ color: memberAccentColor(post.agent) }}
                        >
                          @{post.agent}
                        </span>
                        {post.kind === 'brief' && (
                          <span className="swarm-kind-tag">brief</span>
                        )}
                        <span className="swarm-post-clock">{formatPostClock(post.time)}</span>
                      </div>
                      <div className="swarm-feed-row-preview">
                        {compactPostPreview(post.text, 150)}
                      </div>
                      {post.mentions.length > 0 && (
                        <div className="swarm-feed-mentions">
                          {post.mentions.slice(0, 4).map((m) => (
                            <span key={m} className="swarm-mention-tag">
                              @{m}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Pane 3: Message Reader */}
          <section className="swarm-pane swarm-pane-reader" aria-label="Swarm message reader">
            <div className="swarm-pane-head">
              {selectedPost ? (
                <>
                  <span className="swarm-reader-title">
                    <span className="swarm-post-seq">#{selectedPost.seq}</span>
                    <span
                      className="swarm-post-author"
                      style={{ color: memberAccentColor(selectedPost.agent) }}
                    >
                      @{selectedPost.agent}
                    </span>
                    {selectedPost.kind === 'brief' && (
                      <span className="swarm-kind-tag">brief</span>
                    )}
                    <span className="swarm-post-clock">{selectedPost.time}</span>
                  </span>
                  <div className="swarm-reader-actions">
                    <button
                      type="button"
                      className="quiet-link"
                      disabled={selectedIndex <= 0}
                      onClick={() => selectByIndex(selectedIndex - 1)}
                      title="Previous post ([)"
                    >
                      [←]
                    </button>
                    <button
                      type="button"
                      className="quiet-link"
                      disabled={selectedIndex < 0 || selectedIndex >= filteredPosts.length - 1}
                      onClick={() => selectByIndex(selectedIndex + 1)}
                      title="Next post (])"
                    >
                      [→]
                    </button>
                    <button
                      type="button"
                      className="quiet-link"
                      onClick={() => handleCopyPost(selectedPost)}
                      title="Copy post markdown"
                    >
                      {copiedSeq === selectedPost.seq ? tr('[copied]', '[已复制]') : tr('[copy]', '[复制]')}
                    </button>
                  </div>
                </>
              ) : (
                <span>{tr('MESSAGE', '消息正文')}</span>
              )}
            </div>
            <div className="swarm-pane-scroll swarm-reader-scroll">
              {selectedPost ? (
                <>
                  {selectedPost.mentions.length > 0 && (
                    <div className="swarm-reader-mentions">
                      <span className="swarm-reader-mentions-label">{tr('mentions:', '提及:')}</span>
                      {selectedPost.mentions.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className="swarm-mention-tag swarm-mention-btn"
                          onClick={() =>
                            setFilterMember((cur) => (cur === m ? null : m))
                          }
                          title={tr(`Filter posts by @${m}`, `按 @${m} 筛选消息`)}
                        >
                          @{m}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="assistant-markdown swarm-reader-markdown">
                    <ChatImageContext.Provider value={imageContext}>
                      <MessageMarkdown text={selectedPost.text} />
                    </ChatImageContext.Provider>
                  </div>
                </>
              ) : (
                <div className="swarm-pane-empty">{tr('Select a post to read its full message.', '选择一条消息以查看完整正文。')}</div>
              )}
            </div>
          </section>
        </div>

        <div className="swarm-board-footer">
          <span>{tr('j/k or ↑/↓ navigate · [/] prev/next · f follow newest · click @member to filter', 'j/k 或 ↑/↓ 导航 · [/] 上下条 · f 自动跟随 · 点击 @成员 筛选')}</span>
          <span>{tr('live watching board.jsonl · members.json · plan.json', '实时监听 board.jsonl · members.json · plan.json')}</span>
        </div>
      </div>
      <ImageLightbox image={previewPicture} onClose={() => setPreviewPicture(null)} />
    </div>
  );
};
