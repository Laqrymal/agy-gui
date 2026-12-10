import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isInstantMotion, usePresence, useRetainedValue } from '../hooks/usePresence';
import type { TokenRateMetrics } from '../hooks/useTokenRate';
import type { GitStatusBadge } from '../hooks/useGitPreferences';
import type {
  AttachmentItem,
  ConfigOption,
  InspectorTab,
  QueuedMessagePolicy,
  QueuedPromptItem,
  QuoteItem,
  SlashCommandItem,
  SwarmSnapshot,
  UsageInfo,
  WorkspaceFileEntry,
} from '../types/acp';
import { EffortSlider } from './EffortSlider';
import { FileMentionMenu } from './FileMentionMenu';
import { QuoteTray } from './QuoteTray';
import { ResizeHandle } from './ResizeHandle';
import { SlashMenu } from './SlashMenu';
import { aliveWorkerCount, isSwarmActive } from './SwarmBoard';
import { ActivityWaveform, DecodeText } from './TerminalWidgets';
import { clampValue, PANEL_LIMITS } from '../hooks/usePanelLayout';

interface InputDockProps {
  value: string;
  onChange: (val: string) => void;
  attachments: AttachmentItem[];
  onRemoveAttachment: (id: string) => void;
  quotes: QuoteItem[];
  focusQuoteId: string | null;
  onFocusQuoteHandled: () => void;
  onUpdateQuoteComment: (id: string, comment: string) => void;
  onRemoveQuote: (id: string) => void;
  onClearQuotes: () => void;
  onAddFiles: (files: FileList | File[]) => void;
  onAttachWorkspaceFile: (file: WorkspaceFileEntry) => void;
  onPreviewImage: (url: string, name: string) => void;
  /** Returns true when a prompt was actually sent to the agent. */
  onSubmit: () => boolean | void;
  onCancel: () => void;
  isStreaming: boolean;
  submitStatus?: string;
  queuedPrompts?: QueuedPromptItem[];
  queuedPolicy?: QueuedMessagePolicy;
  onToggleQueuedPolicy?: () => void;
  onSteerQueuedPrompt?: (id: string) => void;
  onEditQueuedPrompt?: (id: string) => void;
  onRemoveQueuedPrompt?: (id: string) => void;
  onPopLastQueuedPrompt?: () => boolean;
  configOptions: ConfigOption[];
  onSetConfig: (configId: string, value: string) => void;
  onCycleMode: () => void;
  modeSweepKey: number;
  commands: SlashCommandItem[];
  onExecuteLocalCommand: (name: string) => boolean;
  usage: UsageInfo;
  tokenRate: TokenRateMetrics;
  inspectorTab: InspectorTab;
  onSelectInspector: (tab: InspectorTab) => void;
  cwd: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  promptHistory: string[];
  gitEnabled?: boolean;
  showGitBranch?: boolean;
  gitBadge?: GitStatusBadge;
  swarm?: SwarmSnapshot | null;
  composerHeight?: number | null;
  onResizeComposer?: (height: number | null) => void;
  onResetComposerHeight?: () => void;
  onResizingChange?: (axis: 'x' | 'y' | null) => void;
}

const MODE_LABELS: Record<string, string> = {
  unknown: '-- MODE UNAVAILABLE --',
  default: '-- DEFAULT --',
  'accept-edits': '-- ACCEPT EDITS --',
  auto: '-- AUTO --',
  plan: '-- PLAN --',
};

export const InputDock: React.FC<InputDockProps> = ({
  value,
  onChange,
  attachments,
  onRemoveAttachment,
  quotes,
  focusQuoteId,
  onFocusQuoteHandled,
  onUpdateQuoteComment,
  onRemoveQuote,
  onClearQuotes,
  onAddFiles,
  onAttachWorkspaceFile,
  onPreviewImage,
  onSubmit,
  onCancel,
  isStreaming,
  submitStatus,
  queuedPrompts = [],
  queuedPolicy = 'next-invocation',
  onToggleQueuedPolicy,
  onSteerQueuedPrompt,
  onEditQueuedPrompt,
  onRemoveQueuedPrompt,
  onPopLastQueuedPrompt,
  configOptions,
  onSetConfig,
  onCycleMode,
  modeSweepKey,
  commands,
  onExecuteLocalCommand,
  usage,
  tokenRate,
  inspectorTab,
  onSelectInspector,
  cwd,
  textareaRef,
  promptHistory,
  gitEnabled = true,
  showGitBranch = true,
  gitBadge,
  swarm = null,
  composerHeight = null,
  onResizeComposer,
  onResetComposerHeight,
  onResizingChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [openDropdown, setOpenDropdown] = useState<'model' | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionFiles, setMentionFiles] = useState<WorkspaceFileEntry[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [sendPulseKey, setSendPulseKey] = useState(0);
  const [launch, setLaunch] = useState<{ key: number; text: string } | null>(null);
  const [killingAttachments, setKillingAttachments] = useState<Set<string>>(() => new Set());
  const [killingQueued, setKillingQueued] = useState<Set<string>>(() => new Set());
  const killTimersRef = useRef<Map<string, number>>(new Map());
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    const timers = killTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleKillAttachment = (id: string) => {
    if (isInstantMotion()) {
      onRemoveAttachment(id);
      return;
    }
    if (killTimersRef.current.has(id)) return;
    setKillingAttachments((prev) => new Set(prev).add(id));
    const timer = window.setTimeout(() => {
      killTimersRef.current.delete(id);
      setKillingAttachments((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      onRemoveAttachment(id);
    }, 135);
    killTimersRef.current.set(id, timer);
  };

  const handleKillQueued = (id: string) => {
    if (!onRemoveQueuedPrompt) return;
    if (isInstantMotion()) {
      onRemoveQueuedPrompt(id);
      return;
    }
    const key = `q:${id}`;
    if (killTimersRef.current.has(key)) return;
    setKillingQueued((prev) => new Set(prev).add(id));
    const timer = window.setTimeout(() => {
      killTimersRef.current.delete(key);
      setKillingQueued((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      onRemoveQueuedPrompt(id);
    }, 135);
    killTimersRef.current.set(key, timer);
  };

  // The sent draft lifts off the prompt line as a short-lived ghost while the
  // real (already cleared) textarea stays interactive underneath it.
  useEffect(() => {
    if (!launch) return;
    const timer = window.setTimeout(() => setLaunch(null), 620);
    return () => window.clearTimeout(timer);
  }, [launch]);

  const blockedSubmitStatus = Boolean(
    submitStatus && submitStatus !== 'steering…' && submitStatus !== 'cancelling…',
  );

  const triggerSubmit = () => {
    if (blockedSubmitStatus) return;
    const firstLine = value.trim().split('\n').find((line) => line.trim())?.trim() ?? '';
    const summary =
      firstLine ||
      (quotes.length > 0
        ? `❝ ${quotes.length} ${quotes.length === 1 ? 'quote' : 'quotes'}`
        : attachments.length > 0
          ? `@ ${attachments.length} ${attachments.length === 1 ? 'attachment' : 'attachments'}`
          : '');
    if (onSubmit() !== true) return;
    const key = sendPulseKey + 1;
    setSendPulseKey(key);
    setLaunch({ key, text: summary.length > 160 ? `${summary.slice(0, 160)}…` : summary });
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`; // CSS caps the height for long drafts.
  }, [value, textareaRef]);

  useEffect(() => {
    if (!openDropdown) return;
    const onClick = () => setOpenDropdown(null);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [openDropdown]);

  const slashQuery = useMemo(() => {
    const match = /^\/([^\s]*)$/.exec(value);
    return match ? match[1].toLowerCase() : null;
  }, [value]);

  const filteredCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return commands.filter(
      (c) =>
        c.name.toLowerCase().includes(slashQuery) ||
        c.description.toLowerCase().includes(slashQuery)
    );
  }, [commands, slashQuery]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);

  const mentionMatch = useMemo(() => {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(value);
    return match ? match[1] : null;
  }, [value]);

  useEffect(() => {
    if (mentionMatch === null) {
      setMentionFiles([]);
      return;
    }
    let cancelled = false;
    setMentionLoading(true);
    setMentionIndex(0);
    const timer = window.setTimeout(() => {
      fetch(`/api/workspace/files?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(mentionMatch)}`)
        .then((r) => (r.ok ? r.json() : { files: [] }))
        .then((data: { files?: WorkspaceFileEntry[] }) => {
          if (!cancelled) {
            setMentionFiles(data.files || []);
            setMentionLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMentionFiles([]);
            setMentionLoading(false);
          }
        });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mentionMatch, cwd]);

  const selectSlashCommand = (cmd: SlashCommandItem) => {
    if (cmd.source === 'tui') {
      const handled = onExecuteLocalCommand(cmd.name);
      if (handled) {
        onChange('');
        return;
      }
    }
    onChange(`/${cmd.name} `);
    textareaRef.current?.focus();
  };

  const selectMentionFile = (file: WorkspaceFileEntry) => {
    const nextVal = value.replace(/(?:^|\s)@([^\s@]*)$/, (m) =>
      m.startsWith(' ') ? ` @${file.relativePath} ` : `@${file.relativePath} `
    );
    onChange(nextVal);
    onAttachWorkspaceFile(file);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || composing || e.keyCode === 229) return;
    if (slashQuery !== null && filteredCommands.length > 0) {
      const visibleCount = Math.min(filteredCommands.length, 14);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % visibleCount);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + visibleCount) % visibleCount);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = filteredCommands[slashIndex];
        if (chosen) selectSlashCommand(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onChange('');
        return;
      }
    }

    if (mentionMatch !== null && mentionFiles.length > 0) {
      const visibleCount = Math.min(mentionFiles.length, 12);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % visibleCount);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + visibleCount) % visibleCount);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = mentionFiles[mentionIndex];
        if (chosen) selectMentionFile(chosen);
        return;
      }
    }

    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      onCycleMode();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      setHistoryCursor(-1);
      triggerSubmit();
      return;
    }

    if (e.key === 'ArrowUp' && !value.includes('\n')) {
      const el = textareaRef.current;
      if (el && el.selectionStart === 0) {
        if (!value && queuedPrompts.length > 0 && onPopLastQueuedPrompt?.()) {
          e.preventDefault();
          setHistoryCursor(-1);
          return;
        }
        if (promptHistory.length > 0) {
          e.preventDefault();
          const nextIdx = Math.min(historyCursor + 1, promptHistory.length - 1);
          setHistoryCursor(nextIdx);
          onChange(promptHistory[promptHistory.length - 1 - nextIdx]);
        }
      }
    } else if (e.key === 'ArrowDown' && historyCursor >= 0 && !value.includes('\n')) {
      e.preventDefault();
      const nextIdx = historyCursor - 1;
      setHistoryCursor(nextIdx);
      onChange(nextIdx < 0 ? '' : promptHistory[promptHistory.length - 1 - nextIdx]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      onAddFiles(files);
    }
  };

  const modelOpt = configOptions.find((c) => c.id === 'model');
  const effortOpt = configOptions.find((c) => c.id === 'thought_level');
  const modeOpt = configOptions.find((c) => c.id === 'mode');

  const currentMode = modeOpt?.currentValue || 'unknown';
  const currentModelName =
    modelOpt?.options.find((o) => o.value === modelOpt.currentValue)?.name ||
    modelOpt?.currentValue ||
    'Gemini 4 Neon';

  const usagePct = usage.size > 0 ? Math.min(100, (usage.used / usage.size) * 100) : 0;
  const hasContent = value.trim().length > 0 || attachments.length > 0 || quotes.length > 0;

  const slashOpen = slashQuery !== null && filteredCommands.length > 0;
  const slashPresence = usePresence(slashOpen, 115, 145);
  const shownSlashCommands = useRetainedValue(slashOpen ? filteredCommands : null, slashPresence.mounted);

  const mentionOpen = slashQuery === null && mentionMatch !== null;
  const mentionPresence = usePresence(mentionOpen, 115, 145);

  const modelMenuOpen = openDropdown === 'model' && Boolean(modelOpt);
  const modelMenuPresence = usePresence(modelMenuOpen, 115, 145);

  const getComposerHeight = () =>
    textareaRef.current?.getBoundingClientRect().height ?? PANEL_LIMITS.composer.min;

  const handleResizeComposer = (startSize: number, delta: number) => {
    if (!onResizeComposer) return;
    const raw = startSize - delta;
    if (delta > 0 && raw <= PANEL_LIMITS.composer.snapAutoBelow) {
      onResizeComposer(null);
      return;
    }
    const maxH = Math.min(PANEL_LIMITS.composer.max, Math.round(window.innerHeight * 0.55));
    onResizeComposer(clampValue(raw, PANEL_LIMITS.composer.min, maxH));
  };

  return (
    <div className="tui-dock-wrapper">
      {onResizeComposer && onResetComposerHeight && (
        <ResizeHandle
          axis="y"
          edge="composer"
          label="Resize prompt composer height"
          getStartSize={getComposerHeight}
          onResize={handleResizeComposer}
          onReset={onResetComposerHeight}
          keyboardSign={-1}
          onActiveChange={onResizingChange}
          anchored={false}
        />
      )}
      {launch && (
        <span key={`beam-${launch.key}`} className="dock-transmit-beam" aria-hidden="true">
          <span className="dock-transmit-beam-head" />
        </span>
      )}
      {slashPresence.mounted && shownSlashCommands && shownSlashCommands.length > 0 && (
        <SlashMenu
          commands={shownSlashCommands}
          activeIndex={slashIndex}
          presence={slashPresence.phase}
          onSelect={selectSlashCommand}
          onHover={setSlashIndex}
        />
      )}

      {mentionPresence.mounted && (
        <FileMentionMenu
          files={mentionFiles}
          loading={mentionLoading}
          activeIndex={mentionIndex}
          presence={mentionPresence.phase}
          onSelect={selectMentionFile}
          onHover={setMentionIndex}
        />
      )}

      {queuedPrompts.length > 0 && (
        <div className="dock-queue-tray" role="region" aria-label="Queued messages">
          <div className="dock-queue-head">
            <span className="dock-queue-label tabular">
              ── QUEUED ({queuedPrompts.length})
            </span>
            <span className="dock-queue-hint">↑ edit last</span>
            {onToggleQueuedPolicy && (
              <button
                type="button"
                className="dock-queue-mode-btn"
                data-mode={queuedPolicy}
                onClick={onToggleQueuedPolicy}
                title="Toggle mid-turn delivery mode (Option+M)"
              >
                [{queuedPolicy === 'send-immediately' ? 'immediate' : 'next turn'} · ⌥M]
              </button>
            )}
          </div>
          <div className="dock-queue-list">
            {queuedPrompts.map((item, idx) => {
              const firstLine = item.text.trim().split('\n').find((l) => l.trim())?.trim() || '';
              const preview =
                firstLine ||
                (item.attachments.length > 0
                  ? `@ ${item.attachments.length} ${item.attachments.length === 1 ? 'attachment' : 'attachments'}`
                  : '(empty)');
              return (
                <div
                  key={item.id}
                  className="dock-queue-item tty-line-insert"
                  data-steering={item.steering || undefined}
                  data-killing={killingQueued.has(item.id) || undefined}
                >
                  <span className="dock-queue-idx tabular">[{idx + 1}]</span>
                  <span className="dock-queue-text">{preview}</span>
                  {item.attachments.length > 0 && firstLine && (
                    <span className="dock-queue-att tabular">@{item.attachments.length}</span>
                  )}
                  <span className="dock-queue-actions">
                    {onSteerQueuedPrompt && (
                      <button
                        type="button"
                        className="dock-queue-act"
                        onClick={() => onSteerQueuedPrompt(item.id)}
                        title={isStreaming ? 'Interrupt active turn and send now' : 'Send now'}
                        aria-label={isStreaming ? `Send queued message ${idx + 1} immediately` : `Send queued message ${idx + 1}`}
                      >
                        {isStreaming ? '[⚡]' : '[↵]'}
                      </button>
                    )}
                    {onEditQueuedPrompt && (
                      <button
                        type="button"
                        className="dock-queue-act"
                        onClick={() => onEditQueuedPrompt(item.id)}
                        aria-label={`Edit queued message ${idx + 1}`}
                      >
                        [edit]
                      </button>
                    )}
                    {onRemoveQueuedPrompt && (
                      <button
                        type="button"
                        className="dock-queue-act"
                        onClick={() => handleKillQueued(item.id)}
                        aria-label={`Remove queued message ${idx + 1}`}
                      >
                        [×]
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <QuoteTray
        quotes={quotes}
        focusQuoteId={focusQuoteId}
        onFocusHandled={onFocusQuoteHandled}
        onUpdateComment={onUpdateQuoteComment}
        onRemoveQuote={onRemoveQuote}
        onClearQuotes={onClearQuotes}
        onSubmit={triggerSubmit}
        onFocusMainInput={() => textareaRef.current?.focus()}
        isStreaming={isStreaming}
      />

      {attachments.length > 0 && (
        <div className="dock-attachments">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="attachment-chip tty-line-insert"
              data-killing={killingAttachments.has(att.id) || undefined}
            >
              {att.kind === 'image' && att.previewUrl ? (
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  onClick={() => onPreviewImage(att.previewUrl!, att.name)}
                />
              ) : (
                <span style={{ color: 'var(--accent)', fontWeight: 700 }}>@</span>
              )}
              <span className="attachment-chip-name">
                {att.name}
              </span>
              <button
                type="button"
                className="attachment-remove"
                onClick={() => handleKillAttachment(att.id)}
                aria-label={`Remove ${att.name}`}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="dock-input-row">
        <span className="dock-prompt-caret" aria-hidden="true">
          {sendPulseKey > 0 && <span key={`ring-${sendPulseKey}`} className="cytus-ring" />}
          <span key={`glyph-${sendPulseKey}`} className="dock-caret-glyph" data-kick={sendPulseKey > 0}>
            ❯
          </span>
        </span>

        <div className="dock-input-field" data-composing={composing}>
          {launch?.text && (
            <span key={`ghost-${launch.key}`} className="dock-launch-ghost" aria-hidden="true">
              {launch.text}
            </span>
          )}
          <textarea
            ref={textareaRef}
            className="dock-textarea"
            rows={1}
            style={
              composerHeight !== null
                ? {
                    height: `${composerHeight}px`,
                    minHeight: `${composerHeight}px`,
                    maxHeight: `${composerHeight}px`,
                  }
                : undefined
            }
            value={value}
            placeholder={
              isStreaming
                ? queuedPolicy === 'send-immediately'
                  ? '  Steer turn… (Enter send · ⌥M queue · Esc stop)'
                  : '  Queue follow-up… (Enter queue · ⌥M steer · Esc stop)'
                : '  Message Antigravity… (/ commands · @ file · drop image)'
            }
            onChange={(e) => onChange(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onPaste={handlePaste}
            aria-label="Prompt input"
          />
        </div>

        <div className="dock-inline-actions">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files?.length) {
                onAddFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            className="quiet-link"
            onClick={() => fileInputRef.current?.click()}
            title="Attach image or file"
            aria-label="Attach file"
          >
            [+]
          </button>

          {submitStatus && <span className="quiet-link" role="status">{submitStatus}</span>}
          {isStreaming ? (
            <>
              {hasContent && (
                <button
                  type="button"
                  className="dock-send-btn dock-queue-send-btn"
                  data-mode={queuedPolicy}
                  onClick={triggerSubmit}
                  disabled={blockedSubmitStatus}
                  title={
                    queuedPolicy === 'send-immediately'
                      ? 'Steer active turn now (Enter · ⌥M to toggle mode)'
                      : 'Queue for next turn (Enter · ⌥M to toggle mode)'
                  }
                >
                  {queuedPolicy === 'send-immediately' ? '[⚡ ↵]' : '[+q ↵]'}
                </button>
              )}
              <button
                type="button"
                className="dock-stop-btn"
                onClick={onCancel}
                disabled={Boolean(submitStatus)}
                title="Stop (Esc)"
              >
                [esc: stop]
              </button>
            </>
          ) : (
            hasContent && (
              <button
                type="button"
                className="dock-send-btn"
                onClick={triggerSubmit}
                disabled={blockedSubmitStatus}
                title="Send (Enter)"
              >
                [↵]
              </button>
            )
          )}
        </div>
      </div>

      {/* Single unified bottom terminal statusline */}
      <div className="tui-status-bar tabular">
        <div className="status-left">
          <button
            type="button"
            className="status-mode-btn"
            onClick={onCycleMode}
            title="Cycle execution mode (Shift+Tab)"
          >
            <DecodeText
              text={MODE_LABELS[currentMode] || currentMode.toUpperCase()}
              trigger={modeSweepKey}
            />
          </button>

          <div className="status-select-wrap">
            <button
              type="button"
              className="quiet-link status-model-trigger"
              data-open={openDropdown === 'model'}
              aria-expanded={openDropdown === 'model'}
              onClick={(e) => {
                e.stopPropagation();
                setOpenDropdown((v) => (v === 'model' ? null : 'model'));
              }}
            >
              <span>{currentModelName}</span>
              <span className="status-caret" aria-hidden="true">▾</span>
            </button>

            {modelMenuPresence.mounted && modelOpt && (
              <div
                className="status-dropdown tty-popup"
                data-presence={modelMenuPresence.phase}
                onClick={(e) => e.stopPropagation()}
              >
                {modelOpt.options.map((choice) => (
                  <button
                    key={choice.value}
                    type="button"
                    className="status-dropdown-item"
                    data-selected={choice.value === modelOpt.currentValue}
                    onClick={() => {
                      onSetConfig('model', choice.value);
                      setOpenDropdown(null);
                    }}
                  >
                    <span>
                      {choice.value === modelOpt.currentValue ? '❯ ' : '  '}
                      {choice.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {effortOpt && (
            <EffortSlider
              options={effortOpt.options}
              value={effortOpt.currentValue}
              onChange={(val) => onSetConfig('thought_level', val)}
              variant="compact"
            />
          )}
        </div>

        <div className="status-right">
          <ActivityWaveform active={isStreaming} />

          {swarm && (() => {
            const swarmOn = isSwarmActive(swarm);
            const liveWorkers = aliveWorkerCount(swarm);
            return (
              <button
                type="button"
                className="quiet-link status-swarm-btn"
                data-active={inspectorTab === 'swarm'}
                data-working={swarm.counts.working > 0 ? 'true' : 'false'}
                data-ended={!swarmOn ? 'true' : 'false'}
                onClick={() => onSelectInspector(inspectorTab === 'swarm' ? 'scope' : 'swarm')}
                title={
                  swarmOn
                    ? `Live Swarm (${swarm.counts.working} working · ${liveWorkers} active workers) — click for side panel or ⌥S for board`
                    : 'Swarm ended (all workers stopped/killed) — click to review archived board posts'
                }
              >
                <span
                  className="swarm-live-dot swarm-live-dot-sm"
                  data-active={swarm.counts.working > 0 ? 'true' : 'false'}
                  aria-hidden="true"
                />
                <span>
                  {swarmOn ? `swarm:${swarm.counts.working}/${liveWorkers || swarm.members.length}` : 'swarm:ended'}
                </span>
              </button>
            );
          })()}

          {gitEnabled && (
            <button
              type="button"
              className="quiet-link status-git-btn"
              data-active={inspectorTab === 'diff'}
              onClick={() => onSelectInspector(inspectorTab === 'diff' ? 'scope' : 'diff')}
              title="Git Workbench — changes, commits, branches & stashes (/git · Ctrl+R)"
            >
              {showGitBranch && gitBadge?.isGitRepo && gitBadge.branch ? (
                <>
                  <span style={{ color: 'var(--ansi-cyan)' }}>git:({gitBadge.branch})</span>
                  {gitBadge.dirtyCount > 0 && (
                    <span style={{ color: 'var(--ansi-orange)', fontWeight: 700 }}>
                      *{gitBadge.dirtyCount}
                    </span>
                  )}
                </>
              ) : (
                'git'
              )}
            </button>
          )}

          <button
            type="button"
            className="quiet-link"
            data-active={inspectorTab === 'usage'}
            onClick={() => onSelectInspector(inspectorTab === 'usage' ? 'scope' : 'usage')}
            title="Account quota (/usage)"
          >
            usage
          </button>

          <button
            type="button"
            className="quiet-link"
            data-active={inspectorTab === 'context'}
            onClick={() => onSelectInspector(inspectorTab === 'context' ? 'scope' : 'context')}
            title="Context window (/context)"
          >
            {usagePct.toFixed(1)}%
          </button>

          {inspectorTab === null && (
            <button
              type="button"
              className="quiet-link status-tps-pill"
              data-active={tokenRate.phase === 'think' || tokenRate.phase === 'output'}
              onClick={() => onSelectInspector('scope')}
              title={`Tokens/sec monitor (avg ${tokenRate.avgTps.toFixed(1)} · peak ${Math.round(tokenRate.peakTps)})`}
            >
              <span className="tps-led" data-phase={tokenRate.phase} />
              <span>{tokenRate.currentTps.toFixed(1)} tok/s</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
