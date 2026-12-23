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
  ThemeId,
  UsageInfo,
  WorkspaceFileEntry,
} from '../types/acp';
import {
  classifySlashCommand,
  extractLeadingSlashCommands,
  slashCommandBadgeMeta,
} from '../data/commands';
import { EffortSlider } from './EffortSlider';
import { FileMentionMenu } from './FileMentionMenu';
import { QuoteTray } from './QuoteTray';
import { ResizeHandle } from './ResizeHandle';
import { SlashMenu } from './SlashMenu';
import { aliveWorkerCount, isSwarmActive } from './SwarmBoard';
import { ActivityWaveform, DecodeText } from './TerminalWidgets';
import { clampValue, PANEL_LIMITS } from '../hooks/usePanelLayout';
import { useI18n } from '../i18n';

interface InputDockProps {
  theme?: ThemeId;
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
  selectedCommands?: SlashCommandItem[];
  onAddCommand?: (cmd: SlashCommandItem) => void;
  onRemoveCommand?: (name: string) => void;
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

const PARAMETERIZED_TUI_COMMANDS = new Set([
  'model',
  'effort',
  'mode',
  'theme',
  'lang',
  'width',
  'fx',
  'workspace',
]);

const MODE_LABELS: Record<string, string> = {
  unknown: '-- MODE UNAVAILABLE --',
  default: '-- DEFAULT --',
  'accept-edits': '-- ACCEPT EDITS --',
  auto: '-- AUTO --',
  plan: '-- PLAN --',
};

export const InputDock: React.FC<InputDockProps> = ({
  theme = 'obsidian-amber',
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
  selectedCommands = [],
  onAddCommand,
  onRemoveCommand,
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
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [caretPos, setCaretPos] = useState<number | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionFiles, setMentionFiles] = useState<WorkspaceFileEntry[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const savedDraftRef = useRef('');
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [sendPulseKey, setSendPulseKey] = useState(0);
  const [launch, setLaunch] = useState<{
    key: number;
    text: string;
    commands: SlashCommandItem[];
  } | null>(null);
  const [killingAttachments, setKillingAttachments] = useState<Set<string>>(() => new Set());
  const [killingQueued, setKillingQueued] = useState<Set<string>>(() => new Set());
  const [killingCommands, setKillingCommands] = useState<Set<string>>(() => new Set());
  const [pingCommand, setPingCommand] = useState<{ name: string; seq: number } | null>(null);
  const killTimersRef = useRef<Map<string, number>>(new Map());
  const [composing, setComposing] = useState(false);
  const { tr } = useI18n();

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

  const addOrPingCommand = (cmd: SlashCommandItem) => {
    const normalized: SlashCommandItem = { ...cmd, kind: classifySlashCommand(cmd) };
    const existing = selectedCommands.find(
      (item) => item.name.toLowerCase() === normalized.name.toLowerCase(),
    );
    if (existing) {
      // Cancel any in-flight kill on the same chip and pulse it to show it's active.
      const killKey = `cmd:${existing.name.toLowerCase()}`;
      const pendingTimer = killTimersRef.current.get(killKey);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        killTimersRef.current.delete(killKey);
        setKillingCommands((prev) => {
          if (!prev.has(existing.name)) return prev;
          const next = new Set(prev);
          next.delete(existing.name);
          return next;
        });
      }
      setPingCommand((prev) => ({ name: existing.name, seq: (prev?.seq ?? 0) + 1 }));
      return;
    }
    onAddCommand?.(normalized);
  };

  const handleKillCommand = (name: string) => {
    if (!onRemoveCommand) return;
    if (isInstantMotion()) {
      onRemoveCommand(name);
      return;
    }
    const key = `cmd:${name.toLowerCase()}`;
    if (killTimersRef.current.has(key)) return;
    setKillingCommands((prev) => new Set(prev).add(name));
    const timer = window.setTimeout(() => {
      killTimersRef.current.delete(key);
      setKillingCommands((prev) => {
        if (!prev.has(name)) return prev;
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
      onRemoveCommand(name);
    }, 160);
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
    const launchedCommands = selectedCommands.map((c) => ({ ...c, kind: classifySlashCommand(c) }));
    const firstLine = value.trim().split('\n').find((line) => line.trim())?.trim() ?? '';
    const summary =
      firstLine ||
      (launchedCommands.length > 0
        ? ''
        : quotes.length > 0
          ? `❝ ${quotes.length} ${quotes.length === 1 ? 'quote' : 'quotes'}`
          : attachments.length > 0
            ? `@ ${attachments.length} ${attachments.length === 1 ? 'attachment' : 'attachments'}`
            : '');
    if (onSubmit() !== true) return;
    savedDraftRef.current = '';
    setHistoryCursor(-1);
    const key = sendPulseKey + 1;
    setSendPulseKey(key);
    setLaunch({
      key,
      text: summary.length > 160 ? `${summary.slice(0, 160)}…` : summary,
      commands: launchedCommands,
    });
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpenDropdown(null);
        modelTriggerRef.current?.focus();
      }
    };
    window.addEventListener('click', onClick);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openDropdown]);

  const slashMatch = useMemo(() => {
    const pos = caretPos === null ? value.length : Math.min(caretPos, value.length);
    const before = value.slice(0, pos);
    const match = /(^|\s)\/([a-zA-Z0-9:._-]*)$/.exec(before);
    if (!match) return null;
    const start = match.index + match[1].length;
    return {
      query: match[2].toLowerCase(),
      start,
      end: pos,
      isWholeInput: start === 0 && pos === value.length,
    };
  }, [value, caretPos]);

  const slashQuery = slashMatch && !slashDismissed ? slashMatch.query : null;

  const filteredCommands = useMemo(() => {
    if (slashQuery === null) return [];
    const kindOrder = (c: SlashCommandItem) => {
      const k = classifySlashCommand(c);
      return k === 'command' ? 0 : k === 'skill' ? 1 : 2;
    };
    const matches = commands.filter(
      (c) =>
        c.name.toLowerCase().includes(slashQuery) ||
        c.description.toLowerCase().includes(slashQuery)
    );
    if (!slashQuery) {
      return [...matches].sort((a, b) => kindOrder(a) - kindOrder(b));
    }
    const rank = (c: SlashCommandItem) => {
      const name = c.name.toLowerCase();
      if (name === slashQuery) return 0;
      if (name.startsWith(slashQuery)) return 1;
      if (name.includes(slashQuery)) return 2;
      return 3;
    };
    return [...matches].sort((a, b) => rank(a) - rank(b) || kindOrder(a) - kindOrder(b));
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

  const selectSlashCommand = (cmd: SlashCommandItem, viaTab = false) => {
    const kind = classifySlashCommand(cmd);
    const removeCurrentSlashToken = (): { nextVal: string; nextCaret: number } => {
      if (!slashMatch) return { nextVal: '', nextCaret: 0 };
      const before = value.slice(0, slashMatch.start);
      const after = value.slice(slashMatch.end);
      // Avoid leaving a double space when removing a token in the middle of a sentence.
      const trimmedAfter = /[ \t]$/.test(before) && /^[ \t]/.test(after) ? after.slice(1) : after;
      return { nextVal: `${before}${trimmedAfter}`, nextCaret: before.length };
    };

    const focusAt = (pos: number) => {
      setCaretPos(pos);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(pos, pos);
      });
    };

    if (kind === 'tui' && !viaTab && !PARAMETERIZED_TUI_COMMANDS.has(cmd.name.toLowerCase())) {
      const handled = onExecuteLocalCommand(cmd.name);
      if (handled) {
        const { nextVal, nextCaret } = removeCurrentSlashToken();
        setSlashDismissed(false);
        onChange(nextVal);
        if (nextVal) focusAt(nextCaret);
        return;
      }
    }
    if (onAddCommand) {
      const { nextVal, nextCaret } = removeCurrentSlashToken();
      addOrPingCommand(cmd);
      setSlashDismissed(false);
      onChange(nextVal);
      focusAt(nextCaret);
      return;
    }
    if (slashMatch) {
      const before = value.slice(0, slashMatch.start);
      const after = value.slice(slashMatch.end);
      const inserted = `/${cmd.name} `;
      onChange(`${before}${inserted}${after}`);
      focusAt(before.length + inserted.length);
      return;
    }
    onChange(`/${cmd.name} `);
    textareaRef.current?.focus();
  };

  const selectMentionFile = (file: WorkspaceFileEntry) => {
    const nextVal = value.replace(/(^|\s)@([^\s@]*)$/, (_m, lead: string) =>
      `${lead}@${file.relativePath} `
    );
    setMentionDismissed(false);
    onChange(nextVal);
    onAttachWorkspaceFile(file);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || composing || e.keyCode === 229) return;
    if (slashQuery !== null && filteredCommands.length > 0) {
      const visibleCount = filteredCommands.length;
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
        if (chosen) selectSlashCommand(chosen, e.key === 'Tab');
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (slashMatch?.isWholeInput) {
          onChange('');
          setCaretPos(0);
        } else {
          setSlashDismissed(true);
        }
        return;
      }
    }

    if (slashQuery === null && mentionMatch !== null && !mentionDismissed) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMentionDismissed(true);
        return;
      }
      if (mentionFiles.length > 0) {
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
    }

    if (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey && !e.altKey && selectedCommands.length > 0) {
      const el = textareaRef.current;
      if (el && el.selectionStart === 0 && el.selectionEnd === 0) {
        const lastActive = [...selectedCommands]
          .reverse()
          .find((cmd) => !killingCommands.has(cmd.name));
        if (lastActive) {
          e.preventDefault();
          handleKillCommand(lastActive.name);
          return;
        }
      }
    }

    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      onCycleMode();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      savedDraftRef.current = '';
      setHistoryCursor(-1);
      triggerSubmit();
      return;
    }

    if (e.key === 'ArrowUp' && !value.includes('\n')) {
      const el = textareaRef.current;
      if (el && el.selectionStart === 0) {
        if (!value && queuedPrompts.length > 0 && onPopLastQueuedPrompt?.()) {
          e.preventDefault();
          savedDraftRef.current = '';
          setHistoryCursor(-1);
          return;
        }
        if (promptHistory.length > 0) {
          e.preventDefault();
          if (historyCursor === -1) {
            savedDraftRef.current = value;
          }
          const nextIdx = Math.min(historyCursor + 1, promptHistory.length - 1);
          setHistoryCursor(nextIdx);
          onChange(promptHistory[promptHistory.length - 1 - nextIdx]);
        }
      }
    } else if (e.key === 'ArrowDown' && historyCursor >= 0 && !value.includes('\n')) {
      e.preventDefault();
      const nextIdx = historyCursor - 1;
      setHistoryCursor(nextIdx);
      if (nextIdx < 0) {
        const draft = savedDraftRef.current;
        savedDraftRef.current = '';
        onChange(draft);
      } else {
        onChange(promptHistory[promptHistory.length - 1 - nextIdx]);
      }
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
  const isCompacting = Boolean(usage.compacting);
  const isCompacted = !isCompacting && Boolean(usage.compacted);
  const prevUsagePct =
    usage.previousUsed && (usage.previousSize || usage.size) > 0
      ? Math.min(100, (usage.previousUsed / (usage.previousSize || usage.size)) * 100)
      : null;
  const hasContent =
    value.trim().length > 0 ||
    attachments.length > 0 ||
    quotes.length > 0 ||
    selectedCommands.length > 0;

  const slashOpen = slashQuery !== null && filteredCommands.length > 0;
  const slashPresence = usePresence(slashOpen, 115, 145);
  const shownSlashCommands = useRetainedValue(slashOpen ? filteredCommands : null, slashPresence.mounted);

  const mentionOpen = slashQuery === null && mentionMatch !== null && !mentionDismissed;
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
          onDismiss={() => {
            setMentionDismissed(true);
            textareaRef.current?.focus();
          }}
        />
      )}

      {queuedPrompts.length > 0 && (
        <div className="dock-queue-tray" role="region" aria-label="Queued messages">
          <div className="dock-queue-head">
            <span className="dock-queue-label tabular">
              {tr(`── QUEUED (${queuedPrompts.length})`, `── 排队中 (${queuedPrompts.length})`)}
            </span>
            <span className="dock-queue-hint">{tr('↑ edit last', '↑ 编辑上一条')}</span>
            {onToggleQueuedPolicy && (
              <button
                type="button"
                className="dock-queue-mode-btn"
                data-mode={queuedPolicy}
                onClick={onToggleQueuedPolicy}
                title={tr('Toggle mid-turn delivery mode (Option+M)', '切换中途发送模式 (Option+M)')}
              >
                [{queuedPolicy === 'send-immediately' ? tr('immediate', '立即插入') : tr('next turn', '下一轮')} · ⌥M]
              </button>
            )}
          </div>
          <div className="dock-queue-list">
            {queuedPrompts.map((item, idx) => {
              const { extracted: queuedCommands, remainder: queuedRemainder } =
                extractLeadingSlashCommands(item.text, commands, { allowEndOfText: true });
              const firstLine =
                queuedRemainder.trim().split('\n').find((l) => l.trim())?.trim() || '';
              const preview =
                firstLine ||
                (queuedCommands.length > 0
                  ? ''
                  : item.attachments.length > 0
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
                  {queuedCommands.length > 0 && (
                    <span className="dock-queue-cmds">
                      {queuedCommands.map((cmd, cIdx) => {
                        const kind = classifySlashCommand(cmd);
                        const badge = slashCommandBadgeMeta(kind);
                        return (
                          <span
                            key={`${cmd.name}-${cIdx}`}
                            className="queue-cmd-chip"
                            data-kind={kind}
                            title={cmd.description ? `/${cmd.name} — ${cmd.description}` : `/${cmd.name}`}
                          >
                            <span className="queue-cmd-glyph" aria-hidden="true">{badge.glyph}</span>
                            <span>/{cmd.name}</span>
                          </span>
                        );
                      })}
                    </span>
                  )}
                  {preview && <span className="dock-queue-text">{preview}</span>}
                  {!preview && <span className="dock-queue-text" />}
                  {item.attachments.length > 0 && (firstLine || queuedCommands.length > 0) && (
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
                        {tr('[edit]', '[编辑]')}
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
                <button
                  type="button"
                  className="attachment-thumb-btn"
                  onClick={() => onPreviewImage(att.previewUrl!, att.name)}
                  aria-label={`Preview ${att.name}`}
                >
                  <img src={att.previewUrl} alt={att.name} />
                </button>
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
            {theme === 'arasaka' ? '//' : '❯'}
          </span>
        </span>

        <div className="dock-composer-main" data-has-commands={selectedCommands.length > 0 || undefined}>
          {selectedCommands.length > 0 && (
            <div className="dock-command-pills" role="list" aria-label="Selected commands and skills">
              {selectedCommands.map((cmd) => {
                const kind = classifySlashCommand(cmd);
                const badge = slashCommandBadgeMeta(kind);
                const isKilling = killingCommands.has(cmd.name);
                const isPinging = pingCommand?.name === cmd.name;
                return (
                  <span
                    key={cmd.name}
                    role="listitem"
                    className="dock-cmd-chip"
                    data-kind={kind}
                    data-killing={isKilling || undefined}
                    title={cmd.description ? `/${cmd.name} — ${cmd.description}` : `/${cmd.name}`}
                  >
                    {isPinging && (
                      <span key={`ping-${pingCommand.seq}`} className="dock-cmd-ping" aria-hidden="true" />
                    )}
                    <span className="dock-cmd-tag" aria-hidden="true">
                      <span className="dock-cmd-glyph">{badge.glyph}</span>
                      <span>{badge.label}</span>
                    </span>
                    <span className="dock-cmd-name">/{cmd.name}</span>
                    {onRemoveCommand && (
                      <button
                        type="button"
                        className="dock-cmd-remove"
                        onClick={() => handleKillCommand(cmd.name)}
                        aria-label={`Remove /${cmd.name}`}
                        title={`Remove /${cmd.name} (Backspace)`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          <div className="dock-input-field" data-composing={composing}>
            {launch && (launch.text || launch.commands.length > 0) && (
              <span key={`ghost-${launch.key}`} className="dock-launch-ghost" aria-hidden="true">
                {launch.commands.map((cmd, idx) => {
                  const kind = classifySlashCommand(cmd);
                  const badge = slashCommandBadgeMeta(kind);
                  return (
                    <span key={`${cmd.name}-${idx}`} className="queue-cmd-chip ghost-cmd-chip" data-kind={kind}>
                      <span className="queue-cmd-glyph">{badge.glyph}</span>
                      <span>/{cmd.name}</span>
                    </span>
                  );
                })}
                {launch.text && <span>{launch.text}</span>}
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
                selectedCommands.length > 0
                  ? isStreaming
                    ? queuedPolicy === 'send-immediately'
                      ? tr('Add note… (Enter steers)', '补充说明…（Enter 立即插入）')
                      : tr('Add note… (Enter queues)', '补充说明…（Enter 加入队列）')
                    : tr('Add instructions… (Enter sends)', '补充指令…（Enter 发送）')
                  : isStreaming
                    ? queuedPolicy === 'send-immediately'
                      ? tr('  Steer turn… (Enter send · ⌥M queue · Esc stop)', '  中途引导…（Enter 发送 · ⌥M 排队 · Esc 停止）')
                      : tr('  Queue follow-up… (Enter queue · ⌥M steer · Esc stop)', '  排队追问…（Enter 排队 · ⌥M 立即插入 · Esc 停止）')
                    : theme === 'arasaka'
                      ? tr('  Enter directive… (/ skills · @ files · drop image)', '  输入指令…（/ 技能 · @ 文件 · 拖入图片）')
                      : tr('  Message Antigravity… (/ commands · @ file · drop image)', '  向 Antigravity 发送消息…（/ 命令 · @ 文件 · 拖入图片）')
              }
              onChange={(e) => {
                if (historyCursor !== -1) {
                  setHistoryCursor(-1);
                  savedDraftRef.current = '';
                }
                if (mentionDismissed) setMentionDismissed(false);
                if (slashDismissed) setSlashDismissed(false);
                const nextRaw = e.currentTarget.value;
                const nextPos = e.currentTarget.selectionStart ?? nextRaw.length;
                if (onAddCommand) {
                  if (nextRaw.startsWith('/')) {
                    const { extracted, remainder } = extractLeadingSlashCommands(nextRaw, commands);
                    if (extracted.length > 0) {
                      for (const cmd of extracted) addOrPingCommand(cmd);
                      setCaretPos(remainder.length);
                      onChange(remainder);
                      return;
                    }
                  }
                  const beforeCaret = nextRaw.slice(0, nextPos);
                  const midMatch = /(^|\s)\/([a-zA-Z0-9:._-]+)[ \t]$/.exec(beforeCaret);
                  if (midMatch) {
                    const typedName = midMatch[2].toLowerCase();
                    const found = commands.find((c) => c.name.toLowerCase() === typedName);
                    if (found && classifySlashCommand(found) !== 'tui') {
                      const tokenStart = midMatch.index + midMatch[1].length;
                      const beforeToken = nextRaw.slice(0, tokenStart);
                      const afterToken = nextRaw.slice(nextPos);
                      const collapsed = `${beforeToken}${afterToken}`;
                      addOrPingCommand(found);
                      setCaretPos(beforeToken.length);
                      onChange(collapsed);
                      window.requestAnimationFrame(() => {
                        const el = textareaRef.current;
                        if (el) el.setSelectionRange(beforeToken.length, beforeToken.length);
                      });
                      return;
                    }
                  }
                }
                setCaretPos(nextPos);
                onChange(nextRaw);
              }}
              onClick={(e) => setCaretPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyUp={(e) => setCaretPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onSelect={(e) => setCaretPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onPaste={handlePaste}
              aria-label="Prompt input"
            />
          </div>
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
            title={tr('Attach image or file', '附加图片或文件')}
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
                      ? tr('Steer active turn now (Enter · ⌥M to toggle mode)', '立即插入当前回复（Enter · ⌥M 切换模式）')
                      : tr('Queue for next turn (Enter · ⌥M to toggle mode)', '加入下一轮队列（Enter · ⌥M 切换模式）')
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
                title={tr('Stop (Esc)', '停止 (Esc)')}
              >
                {tr('[esc: stop]', '[esc: 停止]')}
              </button>
            </>
          ) : (
            hasContent && (
              <button
                type="button"
                className="dock-send-btn"
                onClick={triggerSubmit}
                disabled={blockedSubmitStatus}
                title={tr('Send (Enter)', '发送 (Enter)')}
              >
                {theme === 'arasaka' ? tr('↵ SEND', '↵ 发送') : '[↵]'}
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
            title={tr('Cycle execution mode (Shift+Tab)', '切换执行模式 (Shift+Tab)')}
          >
            <DecodeText
              text={
                currentMode === 'unknown'
                  ? tr('-- MODE UNAVAILABLE --', '-- 模式不可用 --')
                  : MODE_LABELS[currentMode] || currentMode.toUpperCase()
              }
              trigger={modeSweepKey}
            />
          </button>

          <div className="status-select-wrap">
            <button
              ref={modelTriggerRef}
              type="button"
              className="quiet-link status-model-trigger"
              data-open={openDropdown === 'model'}
              aria-haspopup="menu"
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
                ref={modelMenuRef}
                role="menu"
                aria-label="Select model"
                className="status-dropdown tty-popup"
                data-presence={modelMenuPresence.phase}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  const buttons = Array.from(
                    modelMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []
                  );
                  if (buttons.length === 0) return;
                  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    buttons[(idx + 1 + buttons.length) % buttons.length]?.focus();
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
                  }
                }}
              >
                {modelOpt.options.map((choice) => (
                  <button
                    key={choice.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={choice.value === modelOpt.currentValue}
                    className="status-dropdown-item"
                    data-selected={choice.value === modelOpt.currentValue}
                    onClick={() => {
                      onSetConfig('model', choice.value);
                      setOpenDropdown(null);
                      modelTriggerRef.current?.focus();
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
            title={tr('Account quota (/usage)', '账户配额 (/usage)')}
          >
            {tr('usage', '配额')}
          </button>

          <button
            type="button"
            className="quiet-link status-ctx-link"
            data-active={inspectorTab === 'context'}
            data-compacting={isCompacting ? 'true' : undefined}
            data-compacted={isCompacted ? 'true' : undefined}
            onClick={() => onSelectInspector(inspectorTab === 'context' ? 'scope' : 'context')}
            title={
              isCompacting
                ? tr('Compacting context window…', '正在压缩上下文窗口…')
                : isCompacted
                  ? tr(
                      `Context compacted${prevUsagePct !== null ? ` (was ${prevUsagePct.toFixed(1)}%)` : ''} — exact size updates on next message`,
                      `上下文已压缩${prevUsagePct !== null ? `（原 ${prevUsagePct.toFixed(1)}%）` : ''} — 下条消息后更新精确占用`,
                    )
                  : tr('Context window (/context)', '上下文窗口 (/context)')
            }
          >
            {isCompacting ? tr('compacting…', '压缩中…') : isCompacted ? tr('compacted', '已压缩') : `${usagePct.toFixed(1)}%`}
          </button>

          {inspectorTab === null && (
            <button
              type="button"
              className="quiet-link status-tps-pill"
              data-active={tokenRate.phase === 'think' || tokenRate.phase === 'output'}
              onClick={() => onSelectInspector('scope')}
              title={`Average speed: ${tokenRate.avgTps.toFixed(1)} tok/s (live ${tokenRate.currentTps.toFixed(1)} · peak ${Math.round(tokenRate.peakTps)})`}
            >
              <span className="tps-led" data-phase={tokenRate.phase} />
              <span>{tokenRate.avgTps.toFixed(1)} tok/s</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
