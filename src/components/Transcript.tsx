import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { mapActiveVerbForTheme } from '../data/thinkingVerbs';
import type {
  AttachmentItem,
  ConfigOption,
  PendingSessionInfo,
  PlanEntry,
  SlashCommandItem,
  ThemeId,
  TranscriptEntry,
} from '../types/acp';
import { AssistantMessageBlock, UserMessageBlock } from './MessageBlock';
import { PermissionBox } from './PermissionBox';
import { PlanTracker } from './PlanTracker';
import { PromptNavigator } from './PromptNavigator';
import { ChatImage, ChatImageContext } from './ChatImage';
import { CompactStatusBlock } from './CompactStatusBlock';
import { BlossomSpinner, BrailleSpinner, TerminalShimmerText } from './TerminalWidgets';
import { ThinkingBlock } from './ThinkingBlock';
import { ToolCallBlock } from './ToolCallBlock';
import { TurnDiffCard } from './TurnDiffCard';
import { TurnProcessFold } from './TurnProcessFold';
import { usePresence, useRetainedValue } from '../hooks/usePresence';
import { buildCopyTexPayload, extractSelectionTextWithTex } from '../data/copyTex';
import { groupTranscriptEntries } from '../data/turnFold';
import { trackHistoryPage } from './transcriptVisibility';
import { captureReadingPosition, restoreReadingPosition, type ReadingPosition } from './transcriptReadingPosition';
import { WelcomeBanner } from './WelcomeBanner';
import { useI18n } from '../i18n';

// scrollTop can be fractional even though scrollHeight and clientHeight are integers.
const scrollRoundingPx = 1;

interface TranscriptProps {
  theme?: ThemeId;
  sessionId: string | null;
  loadingSession?: PendingSessionInfo | null;
  promptShortcutsEnabled: boolean;
  entries: TranscriptEntry[];
  plan: PlanEntry[];
  isStreaming: boolean;
  activeVerb: string;
  turnStartedAt: number | null;
  globalExpanded: boolean | null;
  acpReady: boolean;
  acpError?: string;
  agentVersion?: string;
  tierName?: string;
  cwd: string;
  isStandalone?: boolean;
  configOptions: ConfigOption[];
  commands?: SlashCommandItem[];
  onRespondPermission: (requestId: string, optionId: string) => void;
  onPreviewImage: (image: HTMLImageElement) => void;
  onPickFolder: () => void;
  onEditPrompt: (text: string, attachments?: AttachmentItem[]) => void;
  onResendPrompt: (text: string, attachments?: AttachmentItem[]) => void;
  showPromptDiff?: boolean;
  gitEnabled?: boolean;
  autoExpandPromptDiff?: boolean;
  onOpenGitPanel?: () => void;
  onGitMutated?: () => void;
  onMarkTurnDiffReverted?: (entryId: string) => void;
  onQuoteSelection?: (text: string, source?: 'assistant' | 'user') => void;
}

function TurnElapsedClock({ turnStartedAt }: { turnStartedAt: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);
  return <>{(turnStartedAt ? Math.max(0, now - turnStartedAt) / 1000 : 0).toFixed(1)}s</>;
}

export const Transcript: React.FC<TranscriptProps> = ({
  theme = 'obsidian-amber',
  sessionId,
  loadingSession = null,
  promptShortcutsEnabled,
  entries,
  plan,
  isStreaming,
  activeVerb,
  turnStartedAt,
  globalExpanded,
  acpReady,
  acpError,
  agentVersion,
  tierName,
  cwd,
  isStandalone = false,
  configOptions,
  commands = [],
  onRespondPermission,
  onPreviewImage,
  onPickFolder,
  onEditPrompt,
  onResendPrompt,
  showPromptDiff = true,
  gitEnabled = true,
  autoExpandPromptDiff = false,
  onOpenGitPanel,
  onGitMutated,
  onMarkTurnDiffReverted,
  onQuoteSelection,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [selectionPill, setSelectionPill] = useState<{
    top: number;
    left: number;
    text: string;
    source?: 'assistant' | 'user';
  } | null>(null);
  const follow = useRef(true);
  const lastPinnedTop = useRef(0);
  const [stickToBottom, setStickToBottom] = useState(true);
  const jumpAnchor = useRef<HTMLElement | null>(null);
  const jumpScrollTop = useRef<number | null>(null);
  const userScrolledAfterJump = useRef(false);
  const { tr } = useI18n();
  const [jumpedPrompt, setJumpedPrompt] = useState<string>();
  const readingPositions = useRef(new Map<string, ReadingPosition>());
  const restoring = useRef<ReadingPosition | null>(null);
  const releaseRestore = () => {
    restoring.current = null;
    userScrolledAfterJump.current = true;
  };
  const handleWheelCapture = (event: React.WheelEvent<HTMLDivElement>) => {
    releaseRestore();
    if (event.deltaY > 0 && jumpAnchor.current) {
      const el = scrollRef.current;
      if (el && el.scrollHeight - el.clientHeight - el.scrollTop <= scrollRoundingPx) {
        jumpAnchor.current = null;
        jumpScrollTop.current = null;
        userScrolledAfterJump.current = false;
        setJumpedPrompt(undefined);
        syncFollowPosition(el);
        setSelectionPill((prev) => (prev ? null : prev));
      }
    }
  };
  const attachScrollport = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    if (!el) return;
    // A keyed scrollport detaches while the outgoing rows still have geometry.
    return () => {
      if (sessionId) {
        if (follow.current) readingPositions.current.delete(sessionId);
        else readingPositions.current.set(sessionId, restoring.current ?? captureReadingPosition(el, jumpAnchor.current?.dataset.promptId));
      }
      scrollRef.current = null;
    };
  }, [sessionId]);
  // App callbacks also capture the current draft. Keep completed user rows
  // memoizable without letting edit/resend use an earlier session's handlers.
  const actions = useRef({ onPreviewImage, onEditPrompt, onResendPrompt, onQuoteSelection });
  useLayoutEffect(() => {
    actions.current = { onPreviewImage, onEditPrompt, onResendPrompt, onQuoteSelection };
  }, [onPreviewImage, onEditPrompt, onResendPrompt, onQuoteSelection]);
  const userActions = useMemo(() => ({
    onEditPrompt: (text: string, files?: AttachmentItem[]) => actions.current.onEditPrompt(text, files),
    onResendPrompt: (text: string, files?: AttachmentItem[]) => actions.current.onResendPrompt(text, files),
  }), []);
  const imageContext = useMemo(() => ({ cwd, preview: (image: HTMLImageElement) => actions.current.onPreviewImage(image) }), [cwd]);

  // ResizeObserver runs after layout. Follow actual height changes, including
  // late fonts and equations, rather than measuring every streamed token.
  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    releaseRestore();
    el.scrollTop = el.scrollHeight;
    lastPinnedTop.current = el.scrollTop;
    jumpAnchor.current = null;
    jumpScrollTop.current = null;
    userScrolledAfterJump.current = false;
    follow.current = true;
    setJumpedPrompt(undefined);
    setStickToBottom(true);
  };
  const syncFollowPosition = (el: HTMLDivElement) => {
    const top = el.scrollTop;
    const atEnd = el.scrollHeight - el.clientHeight - top <= scrollRoundingPx;
    if (atEnd) lastPinnedTop.current = top;
    // Growth below a pinned reader creates a gap without moving them upward.
    else if (follow.current && top >= lastPinnedTop.current - scrollRoundingPx) return;
    if (follow.current !== atEnd) {
      follow.current = atEnd;
      setStickToBottom(atEnd);
    }
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = sessionId && readingPositions.current.get(sessionId);
    if (saved) {
      restoring.current = saved;
      follow.current = false;
      setStickToBottom(false);
      jumpAnchor.current = saved.promptId
        ? el.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(saved.promptId)}"]`) : null;
      setJumpedPrompt(jumpAnchor.current?.dataset.promptId);
      restoreReadingPosition(el, saved);
      jumpScrollTop.current = el.scrollTop;
      userScrolledAfterJump.current = false;
    } else {
      scrollToBottom();
    }
    const observer = new ResizeObserver(() => {
      // Re-anchor as deferred Markdown is replaced by its final layout. Never
      // continue correcting after the reader starts scrolling or navigating.
      if (restoring.current) {
        restoreReadingPosition(el, restoring.current);
        if (!el.querySelector('.pending-history-text')) releaseRestore();
        return;
      }
      // Layout can change before the browser delivers the native scroll event.
      if (!follow.current) return;
      syncFollowPosition(el);
      if (follow.current) scrollToBottom();
    });
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, [sessionId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || restoring.current) return;
    setSelectionPill((prev) => (prev ? null : prev));
    if (jumpAnchor.current) {
      // A direct jump near the bottom still means "read this prompt", not follow new output —
      // unless the user actively scrolls back to the bottom or scrolls the anchor out of view.
      const target = jumpAnchor.current.getBoundingClientRect();
      const port = el.getBoundingClientRect();
      const visible = target.bottom > port.top && target.top < port.bottom;
      const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= scrollRoundingPx;
      const scrolledToBottom =
        atEnd &&
        (userScrolledAfterJump.current ||
          (jumpScrollTop.current !== null && el.scrollTop > jumpScrollTop.current + 2));
      if (visible && !scrolledToBottom) return;
      jumpAnchor.current = null;
      jumpScrollTop.current = null;
      userScrolledAfterJump.current = false;
      setJumpedPrompt(undefined);
    }
    syncFollowPosition(el);
  };

  const detectSelectionSource = (node: Node | null): 'assistant' | 'user' | undefined => {
    const el = node instanceof Element ? node : node?.parentElement;
    if (!el) return undefined;
    if (el.closest('.tui-user-turn')) return 'user';
    if (el.closest('.tui-assistant-turn')) return 'assistant';
    return undefined;
  };

  const refreshSelectionPill = useCallback(() => {
    if (!actions.current.onQuoteSelection) {
      setSelectionPill(null);
      return;
    }
    const port = scrollRef.current;
    const viewport = viewportRef.current;
    const sel = window.getSelection();
    if (!port || !viewport || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPill(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!port.contains(range.startContainer) || !port.contains(range.endContainer)) {
      setSelectionPill(null);
      return;
    }
    const text = extractSelectionTextWithTex(sel);
    if (!text) {
      setSelectionPill(null);
      return;
    }
    const rawRect = range.getBoundingClientRect();
    const rect =
      rawRect.width === 0 && rawRect.height === 0
        ? range.getClientRects()[0] ?? rawRect
        : rawRect;
    const vpRect = viewport.getBoundingClientRect();
    if (rect.bottom < vpRect.top || rect.top > vpRect.bottom) {
      setSelectionPill(null);
      return;
    }
    const pillWidth = 88;
    const rawLeft = rect.left - vpRect.left + rect.width / 2 - pillWidth / 2;
    const left = Math.max(10, Math.min(vpRect.width - pillWidth - 14, rawLeft));
    const spaceAbove = rect.top - vpRect.top;
    const top =
      spaceAbove >= 36
        ? spaceAbove - 32
        : Math.min(vpRect.height - 34, rect.bottom - vpRect.top + 6);

    setSelectionPill({
      top,
      left,
      text,
      source: detectSelectionSource(range.startContainer),
    });
  }, []);

  const commitQuoteSelection = useCallback(
    (explicitText?: string, explicitSource?: 'assistant' | 'user') => {
      const handler = actions.current.onQuoteSelection;
      if (!handler) return;
      const sel = window.getSelection();
      const text = explicitText ?? extractSelectionTextWithTex(sel);
      if (!text) return;
      const source =
        explicitSource ??
        (sel && sel.rangeCount > 0 ? detectSelectionSource(sel.getRangeAt(0).startContainer) : undefined);
      handler(text, source);
      sel?.removeAllRanges();
      setSelectionPill(null);
    },
    []
  );

  useEffect(() => {
    setSelectionPill(null);
  }, [sessionId]);

  useEffect(() => {
    let timer = 0;
    const scheduleRefresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refreshSelectionPill, 45);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'q') {
        const port = scrollRef.current;
        const sel = window.getSelection();
        if (
          port &&
          sel &&
          !sel.isCollapsed &&
          sel.rangeCount > 0 &&
          port.contains(sel.getRangeAt(0).startContainer)
        ) {
          event.preventDefault();
          commitQuoteSelection();
        }
      }
    };
    const onQuoteSelectionEvent = () => {
      const port = scrollRef.current;
      const sel = window.getSelection();
      if (
        port &&
        sel &&
        !sel.isCollapsed &&
        sel.rangeCount > 0 &&
        port.contains(sel.getRangeAt(0).startContainer)
      ) {
        commitQuoteSelection();
      }
    };
    document.addEventListener('selectionchange', scheduleRefresh);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('agy:quote-selection', onQuoteSelectionEvent);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', scheduleRefresh);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('agy:quote-selection', onQuoteSelectionEvent);
    };
  }, [refreshSelectionPill, commitQuoteSelection]);

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }
      const payload = buildCopyTexPayload(window.getSelection());
      if (!payload) return;
      event.clipboardData.setData('text/plain', payload.plain);
      if (payload.html) {
        event.clipboardData.setData('text/html', payload.html);
      }
      event.preventDefault();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, []);

  const prompts = useMemo(() => entries.filter(entry => entry.kind === 'user'), [entries]);
  const jumpToPrompt = useCallback((id: string) => {
    const port = scrollRef.current;
    const target = port?.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(id)}"]`);
    if (!target || !port) return;
    restoring.current = null;
    follow.current = false;
    jumpAnchor.current = target;
    userScrolledAfterJump.current = false;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    jumpScrollTop.current = port.scrollTop;
    setJumpedPrompt(id);
    setStickToBottom(false);
  }, []);

  const activePermissionId = useMemo(() =>
    entries.findLast(e => e.kind === 'permission' && !e.permission.resolved)?.id, [entries]);

  const lastUserId = prompts.at(-1)?.id ?? null;
  const streamingMetaRef = useRef<{
    sessionId: string | null;
    streamingTurnId: string | null;
    wasStreaming: boolean;
  }>({
    sessionId,
    streamingTurnId: isStreaming ? lastUserId : null,
    wasStreaming: isStreaming,
  });
  const justFinishedTurnId =
    streamingMetaRef.current.sessionId === sessionId &&
    streamingMetaRef.current.wasStreaming &&
    !isStreaming
      ? streamingMetaRef.current.streamingTurnId
      : null;

  useLayoutEffect(() => {
    streamingMetaRef.current = {
      sessionId,
      streamingTurnId: isStreaming ? lastUserId : null,
      wasStreaming: isStreaming,
    };
  }, [sessionId, isStreaming, lastUserId]);

  // A prompt the user just sent "lands" in the transcript once. History
  // replays and session switches never animate their existing prompts.
  const [landingId, setLandingId] = useState<string | null>(null);
  const lastPromptRef = useRef<{ sessionId: string | null; id: string | null }>({ sessionId, id: lastUserId });
  useLayoutEffect(() => {
    const prev = lastPromptRef.current;
    lastPromptRef.current = { sessionId, id: lastUserId };
    if (prev.sessionId === sessionId && lastUserId && lastUserId !== prev.id && isStreaming) {
      setLandingId(lastUserId);
    }
  }, [sessionId, lastUserId, isStreaming]);
  useEffect(() => {
    if (!landingId) return;
    const timer = window.setTimeout(() => setLandingId(null), 900);
    return () => window.clearTimeout(timer);
  }, [landingId]);
  useEffect(() => {
    setLandingId(null);
  }, [sessionId]);

  const displayNodes = useMemo(
    () => groupTranscriptEntries(entries, { isStreaming, activePlan: plan }),
    [entries, isStreaming, plan]
  );

  const rows = useMemo(() => {
    const renderEntry = (entry: TranscriptEntry, index: number, insideFold = false): React.ReactNode => {
      if (entry.kind === 'image') return <div key={entry.id} className="assistant-inline-image">
        <ChatImage source={entry.src} name={entry.name} />
      </div>;
      if (entry.kind === 'user') {
        return (
          <UserMessageBlock
            key={entry.id}
            id={entry.id}
            text={entry.text}
            attachments={entry.attachments}
            commands={commands}
            deferHistory={!insideFold && entries.length > 24 && index < entries.length - 3}
            timestamp={entry.timestamp}
            isStreaming={isStreaming}
            landing={entry.id === landingId}
            {...userActions}
          />
        );
      }
      if (entry.kind === 'thought') {
        return (
          <ThinkingBlock
            key={entry.id}
            id={entry.id}
            text={entry.text}
            startedAt={entry.startedAt}
            completedAt={entry.completedAt}
            streaming={entry.streaming}
            verb={entry.verb}
            theme={theme}
            globalExpanded={globalExpanded}
          />
        );
      }
      if (entry.kind === 'plan') {
        return isStreaming && entry.steps === plan ? null : <PlanTracker key={entry.id} plan={entry.steps} />;
      }
      if (entry.kind === 'tool') {
        if (entry.tool.planApplied && entry.tool.status === 'completed') return null;
        return (
          <ToolCallBlock
            key={entry.id}
            tool={entry.tool}
            globalExpanded={globalExpanded}
          />
        );
      }
      if (entry.kind === 'permission') {
        return (
          <PermissionBox
            key={entry.id}
            permission={entry.permission}
            onRespond={onRespondPermission}
            isActive={entry.id === activePermissionId}
          />
        );
      }
      if (entry.kind === 'assistant') {
        // A replayed or late chunk may still carry the message's streaming flag.
        const writingReply = isStreaming && index === entries.length - 1 && entry.streaming === true;
        return (
          <AssistantMessageBlock
            deferHistory={!insideFold && entries.length > 24 && index < entries.length - 3 && !writingReply}
            key={entry.id}
            id={entry.id}
            text={entry.text}
            streaming={writingReply}
            startedAt={entry.startedAt}
            completedAt={entry.completedAt}
            usage={entry.usage}
            verb={entry.verb}
            theme={theme}
          />
        );
      }
      if (entry.kind === 'compact') {
        return <CompactStatusBlock key={entry.id} compact={entry.compact} />;
      }
      if (entry.kind === 'turn_diff') {
        if (!showPromptDiff) return null;
        return (
          <TurnDiffCard
            key={entry.id}
            id={entry.id}
            cwd={entry.cwd}
            diff={entry.diff}
            gitEnabled={gitEnabled}
            autoExpand={autoExpandPromptDiff}
            globalExpanded={globalExpanded}
            onOpenGitPanel={() => onOpenGitPanel?.()}
            onGitMutated={() => onGitMutated?.()}
            onMarkReverted={(entryId) => onMarkTurnDiffReverted?.(entryId)}
          />
        );
      }
      return (
        <div key={entry.id} className="tui-system-msg tty-entry" data-level={entry.level}>
          <span style={{ fontWeight: 700 }}>
            {entry.level === 'error' ? '[ERR]' : entry.level === 'warning' ? '[WRN]' : '[SYS]'}
          </span>
          <span>{entry.text}</span>
        </div>
      );
    };

    return displayNodes.map((node) => {
      if (node.kind === 'turn_process') {
        return (
          <TurnProcessFold
            key={node.id}
            summary={node.summary}
            animateAutoFold={node.userEntryId === justFinishedTurnId}
            globalExpanded={globalExpanded}
          >
            {node.entries.map(({ entry, originalIndex }) => renderEntry(entry, originalIndex, true))}
          </TurnProcessFold>
        );
      }
      return renderEntry(node.entry, node.originalIndex, false);
    }).filter(row => row !== null);
  },
    [displayNodes, entries.length, plan, isStreaming, userActions, commands, globalExpanded, activePermissionId, onRespondPermission, showPromptDiff, gitEnabled, autoExpandPromptDiff, onOpenGitPanel, onGitMutated, onMarkTurnDiffReverted, justFinishedTurnId, landingId, theme]);

  // Small, stable groups bound layout and paint work without estimating
  // page heights or removing any selectable rows and controls.
  const pages = useMemo(() => {
    const size = 6;
    const result = [];
    for (let start = 0; start < rows.length; start += size) {
      const historical = start + size < rows.length;
      result.push(
        <div key={start} className="transcript-page" ref={historical ? trackHistoryPage : undefined}>
          {rows.slice(start, start + size)}
        </div>
      );
    }
    return result;
  }, [rows]);

  const quotePillPresence = usePresence(Boolean(selectionPill), 105, 130);
  const shownPill = useRetainedValue(selectionPill, quotePillPresence.mounted);
  const jumpBtnPresence = usePresence(!loadingSession && !stickToBottom && entries.length > 0, 115, 140);
  const hasRunningCompact = useMemo(
    () => entries.some((entry) => entry.kind === 'compact' && entry.compact.status === 'running'),
    [entries],
  );

  return (
    <ChatImageContext.Provider value={imageContext}>
      <div className="transcript-viewport" ref={viewportRef} data-loading={loadingSession ? 'true' : undefined}>
        {prompts.length > 0 && (
          <PromptNavigator
            key={sessionId}
            prompts={prompts}
            currentId={stickToBottom ? prompts.at(-1)?.id : jumpedPrompt}
            shortcutsEnabled={promptShortcutsEnabled}
            onJump={jumpToPrompt}
          />
        )}
        <div key={`scroll:${sessionId}`} ref={attachScrollport} className="transcript-scroll" data-workspace-path={cwd}
          onScroll={handleScroll} onMouseUp={refreshSelectionPill}
          onWheelCapture={handleWheelCapture} onPointerDownCapture={releaseRestore}
          onKeyDownCapture={releaseRestore}>
          <div className="transcript-inner tty-session-redraw">
            {entries.length === 0 ? (
              <WelcomeBanner
                theme={theme}
                acpReady={acpReady}
                acpError={acpError}
                agentVersion={agentVersion}
                tierName={tierName}
                cwd={cwd}
                isStandalone={isStandalone}
                configOptions={configOptions}
                onPickFolder={onPickFolder}
              />
            ) : (
              <>
                {pages}

                {isStreaming && !hasRunningCompact && (
                  <div className="tui-activity-row tty-entry" role="status">
                    <BlossomSpinner />
                    <TerminalShimmerText text={mapActiveVerbForTheme(activeVerb, theme)} />
                    <span className="activity-meta tabular">
                      (<TurnElapsedClock turnStartedAt={turnStartedAt} /> · {tr('esc to interrupt', '按 Esc 中断')})
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {loadingSession && (
          <div
            key={`loading:${loadingSession.action}:${loadingSession.sessionId ?? loadingSession.cwd}`}
            className="session-loading-screen tty-session-redraw"
            role="status"
            aria-live="polite"
            aria-label="Loading session"
          >
            <div className="session-load-progress" aria-hidden="true" />
            <div className="session-loading-inner">
              <div className="session-loading-card">
                <div className="session-loading-head">
                  <span className="session-loading-caret" aria-hidden="true">❯</span>
                  <span className="session-loading-op">
                    {loadingSession.action === 'session_new'
                      ? tr('INIT SESSION', '初始化会话')
                      : loadingSession.action === 'session_fork'
                        ? tr('FORK SESSION', '分叉会话')
                        : tr('ATTACH SESSION', '载入会话')}
                  </span>
                  <span className="session-loading-rule" aria-hidden="true" />
                </div>
                <div className="session-loading-meta tabular">
                  <span className="meta-k">{tr('SESSION', '会话')}</span>
                  <span className="meta-v" style={{ color: 'var(--fg-primary)' }}>
                    {loadingSession.title || (loadingSession.action === 'session_new' ? tr('New session', '新会话') : tr('Conversation', '对话'))}
                  </span>
                  <span className="meta-k">{tr('WORKDIR', '目录')}</span>
                  <span className="meta-v" style={{ color: 'var(--ansi-cyan)' }}>
                    {loadingSession.standalone
                      ? tr('standalone · isolated sandbox', '独立对话 · 隔离沙箱')
                      : loadingSession.cwd.replace(/^\/Users\/[^/]+/, '~')}
                  </span>
                  <span className="meta-k">{tr('BUFFER', '缓冲')}</span>
                  <span className="meta-v session-loading-status">
                    <BrailleSpinner />
                    <span>
                      {loadingSession.action === 'session_new'
                        ? tr('allocating fresh context…', '正在初始化全新上下文…')
                        : loadingSession.action === 'session_fork'
                          ? tr('cloning branch transcript…', '正在克隆分支记录…')
                          : tr('replaying conversation buffer…', '正在回放对话缓冲…')}
                    </span>
                  </span>
                </div>
              </div>

              <div className="session-loading-skeleton" aria-hidden="true">
                <div className="session-skel-turn">
                  <span className="session-skel-glyph">❯</span>
                  <div className="session-skel-lines">
                    <span className="session-skel-bar" style={{ width: '56%' }} />
                    <span className="session-skel-bar" style={{ width: '32%' }} />
                  </div>
                </div>
                <div className="session-skel-turn" data-role="assistant">
                  <span className="session-skel-glyph">●</span>
                  <div className="session-skel-lines">
                    <span className="session-skel-bar" style={{ width: '88%' }} />
                    <span className="session-skel-bar" style={{ width: '74%' }} />
                    <span className="session-skel-bar" style={{ width: '61%' }} />
                  </div>
                </div>
                <div className="session-skel-turn" data-role="assistant">
                  <span className="session-skel-glyph">●</span>
                  <div className="session-skel-lines">
                    <span className="session-skel-bar" style={{ width: '79%' }} />
                    <span className="session-skel-bar" style={{ width: '44%' }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {quotePillPresence.mounted && shownPill && (
          <div
            className="selection-quote-bar tty-popup"
            data-presence={quotePillPresence.phase}
            style={{ top: shownPill.top, left: shownPill.left }}
            role="toolbar"
            aria-label="Selection actions"
          >
            <button
              type="button"
              className="selection-quote-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commitQuoteSelection(shownPill.text, shownPill.source)}
              title={tr('Quote selection in next prompt (⌘⇧Q)', '将选中内容引用到输入框 (⌘⇧Q)')}
            >
              <span className="selection-quote-glyph" aria-hidden="true">❝</span>
              <span>{tr('Quote', '引用')}</span>
            </button>
          </div>
        )}

        {jumpBtnPresence.mounted && (
          <button
            type="button"
            className="jump-bottom-btn tty-popup"
            data-presence={jumpBtnPresence.phase}
            onClick={scrollToBottom}
          >
            <span>{tr('↓ LATEST', '↓ 最新消息')}</span>
          </button>
        )}
      </div>
    </ChatImageContext.Provider>
  );
};
