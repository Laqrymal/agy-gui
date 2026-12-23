import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SessionSummary } from '../types/acp';
import { usePresence } from '../hooks/usePresence';
import { useI18n } from '../i18n';
import { PaneLock } from './AmbientFx';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  tag: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  sessions: SessionSummary[];
  onNewSession: () => void;
  onForkSession: () => void;
  onSelectSession: (s: SessionSummary) => void;
  onPickFolder: () => void;
  onToggleSidebar: () => void;
  onOpenScope: () => void;
  onCycleSculpture: () => void;
  onOpenDiff: () => void;
  onOpenContext: () => void;
  onOpenUsage: () => void;
  onOpenShortcuts: () => void;
  hasSwarm?: boolean;
  onOpenSwarmBoard?: () => void;
  onCycleTheme: () => void;
  onToggleLanguage?: () => void;
  onToggleFont: () => void;
  onToggleCrt: () => void;
  onCycleFx: () => void;
  onReplayBoot: () => void;
  onOpenSettings: () => void;
  onToggleAllFolds: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  sessions,
  onNewSession,
  onForkSession,
  onSelectSession,
  onPickFolder,
  onToggleSidebar,
  onOpenScope,
  onCycleSculpture,
  onOpenDiff,
  onOpenContext,
  onOpenUsage,
  onOpenShortcuts,
  hasSwarm = false,
  onOpenSwarmBoard,
  onCycleTheme,
  onToggleLanguage,
  onToggleFont,
  onToggleCrt,
  onCycleFx,
  onReplayBoot,
  onOpenSettings,
  onToggleAllFolds,
}) => {
  const { tr } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery('');
      setActiveIdx(0);
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        inputRef.current?.focus();
      }, 10);
      return () => {
        if (focusTimerRef.current !== null) {
          window.clearTimeout(focusTimerRef.current);
          focusTimerRef.current = null;
        }
      };
    } else if (previousFocusRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }
  }, [open]);

  const items = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      { id: 'open-settings', label: tr('Open Antigravity Settings', '打开 Antigravity 设置'), hint: '⌘,', tag: 'CFG', run: onOpenSettings },
      ...(onToggleLanguage
        ? [{ id: 'toggle-language', label: tr('Switch Interface Language (English / 中文)', '切换界面语言（English / 中文）'), hint: '/lang', tag: 'UI', run: onToggleLanguage }]
        : []),
      { id: 'new-session', label: tr('New Session in Current Workspace', '在当前工作区新建对话'), hint: '/new', tag: 'CMD', run: onNewSession },
      { id: 'pick-folder', label: tr('Add Workspace Directory (Finder or /workspace <path>)', '添加工作区目录（访达或 /workspace <路径>）'), hint: '/workspace', tag: 'DIR', run: onPickFolder },
      { id: 'fork-session', label: tr('Fork Active Session Branch', '分叉当前会话'), hint: '/fork', tag: 'CMD', run: onForkSession },
      { id: 'open-scope', label: tr('Open [03] Physics Sculpture & Telemetry Scope', '打开右侧观测台与遥测栏'), hint: '/scope', tag: 'PANE', run: onOpenScope },
      ...(hasSwarm && onOpenSwarmBoard
        ? [{ id: 'open-swarm-board', label: tr('Open Live Swarm Status Board', '打开实时 Swarm 协作面板'), hint: '⌥S · /swarm board', tag: 'SWARM', run: onOpenSwarmBoard }]
        : []),
      { id: 'cycle-art', label: tr('Next Ambient Physics Sculpture (50-item deck)', '切换右侧观测台下一个动画'), hint: '/art', tag: 'FX', run: onCycleSculpture },
      { id: 'open-diff', label: tr('Open [03] Git Workbench (Diff, Stage, Commit, Log, Branches, Stash)', '打开 Git 工作台（差异、暂存、提交、日志、分支、贮藏）'), hint: 'Ctrl+R · /git', tag: 'GIT', run: onOpenDiff },
      { id: 'open-context', label: tr('Open [03] Context Window Meter', '打开上下文窗口统计'), hint: '/context', tag: 'PANE', run: onOpenContext },
      { id: 'open-usage', label: tr('Show Account Quota Usage (agy usage)', '查看账户配额使用情况'), hint: '/usage', tag: 'PANE', run: onOpenUsage },
      { id: 'cycle-theme', label: tr('Cycle Palette (AMBER / PAPER / ARASAKA)', '切换主题配色（Amber / Paper / ARASAKA）'), hint: '/theme', tag: 'UI', run: onCycleTheme },
      { id: 'toggle-crt', label: tr('Toggle CRT Scanlines & Phosphor Matrix', '开关 CRT 扫描线与终端质感'), hint: '/crt', tag: 'FX', run: onToggleCrt },
      { id: 'cycle-fx', label: tr('Cycle Ambient Effects (FULL / CALM / OFF)', '切换动效等级（完整 / 柔和 / 关闭）'), hint: '/fx', tag: 'FX', run: onCycleFx },
      { id: 'replay-boot', label: tr('Replay CRT Boot Sequence', '重播开机自检动画'), hint: '/boot', tag: 'FX', run: onReplayBoot },
      { id: 'toggle-font', label: tr('Toggle Typography (MONO / PROSE)', '切换字体排版（等宽终端 / 混排阅读）'), hint: '/font', tag: 'UI', run: onToggleFont },
      { id: 'toggle-sidebar', label: tr('Toggle [01] Sessions Pane', '切换左侧会话栏'), hint: '⌘B', tag: 'PANE', run: onToggleSidebar },
      { id: 'toggle-folds', label: tr('Expand / Collapse All Thinking & Tools', '全部展开 / 收起思考与工具调用'), hint: 'Ctrl+O', tag: 'UI', run: onToggleAllFolds },
      { id: 'open-shortcuts', label: tr('Show TUI Keyboard Bindings', '查看键盘快捷键说明'), hint: '/shortcuts', tag: 'HELP', run: onOpenShortcuts },
    ];

    const sessionItems: PaletteAction[] = sessions.slice(0, 12).map((s) => ({
      id: `sess-${s.sessionId}`,
      label: s.title || tr('untitled', '未命名'),
      hint: s.cwd.replace(/^\/Users\/[^/]+/, '~'),
      tag: 'LOAD',
      run: () => onSelectSession(s),
    }));

    const all = [...actions, ...sessionItems];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.tag.toLowerCase().includes(q) ||
        (item.hint && item.hint.toLowerCase().includes(q))
    );
  }, [
    query,
    sessions,
    onNewSession,
    onPickFolder,
    onForkSession,
    onOpenScope,
    onCycleSculpture,
    onOpenDiff,
    onOpenContext,
    onOpenUsage,
    onCycleTheme,
    onToggleLanguage,
    onToggleCrt,
    onCycleFx,
    onReplayBoot,
    onOpenSettings,
    onToggleFont,
    onToggleSidebar,
    onToggleAllFolds,
    onOpenShortcuts,
    hasSwarm,
    onOpenSwarmBoard,
    onSelectSession,
    tr,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    setActiveIdx((prev) => (items.length === 0 ? 0 : Math.min(prev, items.length - 1)));
  }, [items.length]);

  const safeActiveIdx = items.length === 0 ? -1 : Math.min(activeIdx, items.length - 1);

  useEffect(() => {
    if (!open || safeActiveIdx < 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, safeActiveIdx]);

  useEffect(() => {
    if (!open) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && paletteRef.current) {
        const focusables = Array.from(
          paletteRef.current.querySelectorAll<HTMLElement>(
            'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || !paletteRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || !paletteRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [open, onClose]);

  const { mounted, phase } = usePresence(open, 130, 170);
  if (!mounted) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = safeActiveIdx >= 0 ? items[safeActiveIdx] : undefined;
      if (chosen) {
        chosen.run();
        onClose();
      }
    }
  };

  return (
    <div
      className="overlay-backdrop"
      data-presence={phase}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        ref={paletteRef}
        className="command-palette tty-popup"
        data-presence={phase}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <PaneLock />
        <div className="palette-input-row">
          <span style={{ color: 'var(--accent)', fontWeight: 700 }}>❯</span>
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('fzf commands & sessions…', '搜索命令与会话…')}
            aria-label="Filter commands and sessions"
          />
          <span className="keycap">ESC</span>
        </div>

        <div ref={listRef} className="palette-list">
          {items.length === 0 ? (
            <div style={{ padding: '14px 10px', fontSize: 11.5, color: 'var(--fg-dim)', textAlign: 'center' }}>
              {tr('(0 matches)', '（无匹配结果）')}
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className="palette-item"
                data-active={idx === safeActiveIdx}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
              >
                <span className="palette-item-left">
                  <span style={{ fontWeight: 700 }}>{idx === safeActiveIdx ? '❯' : ' '}</span>
                  <span style={{ opacity: 0.72, fontSize: 10.5 }}>[{item.tag}]</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.label}
                  </span>
                </span>
                {item.hint && <span className="palette-hint">{item.hint}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
