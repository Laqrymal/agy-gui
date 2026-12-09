import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SessionSummary } from '../types/acp';
import { usePresence } from '../hooks/usePresence';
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
  onToggleFont,
  onToggleCrt,
  onCycleFx,
  onReplayBoot,
  onOpenSettings,
  onToggleAllFolds,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      { id: 'open-settings', label: 'Open Antigravity Settings', hint: '⌘,', tag: 'CFG', run: onOpenSettings },
      { id: 'new-session', label: 'New Session in Current Workspace', hint: '/new', tag: 'CMD', run: onNewSession },
      { id: 'pick-folder', label: 'Add Workspace Directory (Finder or /workspace <path>)', hint: '/workspace', tag: 'DIR', run: onPickFolder },
      { id: 'fork-session', label: 'Fork Active Session Branch', hint: '/fork', tag: 'CMD', run: onForkSession },
      { id: 'open-scope', label: 'Open [03] Physics Sculpture & Telemetry Scope', hint: '/scope', tag: 'PANE', run: onOpenScope },
      ...(hasSwarm && onOpenSwarmBoard
        ? [{ id: 'open-swarm-board', label: 'Open Live Swarm Status Board', hint: '⌥S · /swarm board', tag: 'SWARM', run: onOpenSwarmBoard }]
        : []),
      { id: 'cycle-art', label: 'Next Ambient Physics Sculpture (50-item deck)', hint: '/art', tag: 'FX', run: onCycleSculpture },
      { id: 'open-diff', label: 'Open [03] Git Workbench (Diff, Stage, Commit, Log, Branches, Stash)', hint: 'Ctrl+R · /git', tag: 'GIT', run: onOpenDiff },
      { id: 'open-context', label: 'Open [03] Context Window Meter', hint: '/context', tag: 'PANE', run: onOpenContext },
      { id: 'open-usage', label: 'Show Account Quota Usage (agy usage)', hint: '/usage', tag: 'PANE', run: onOpenUsage },
      { id: 'cycle-theme', label: 'Cycle Palette (AMBER / CYTUS-OS / P31-CRT / PAPER)', hint: '/theme', tag: 'UI', run: onCycleTheme },
      { id: 'toggle-crt', label: 'Toggle CRT Scanlines & Phosphor Matrix', hint: '/crt', tag: 'FX', run: onToggleCrt },
      { id: 'cycle-fx', label: 'Cycle Ambient Effects (FULL / CALM / OFF)', hint: '/fx', tag: 'FX', run: onCycleFx },
      { id: 'replay-boot', label: 'Replay CRT Boot Sequence', hint: '/boot', tag: 'FX', run: onReplayBoot },
      { id: 'toggle-font', label: 'Toggle Typography (MONO / PROSE)', hint: '/font', tag: 'UI', run: onToggleFont },
      { id: 'toggle-sidebar', label: 'Toggle [01] Sessions Pane', hint: '⌘B', tag: 'PANE', run: onToggleSidebar },
      { id: 'toggle-folds', label: 'Expand / Collapse All Thinking & Tools', hint: 'Ctrl+O', tag: 'UI', run: onToggleAllFolds },
      { id: 'open-shortcuts', label: 'Show TUI Keyboard Bindings', hint: '/shortcuts', tag: 'HELP', run: onOpenShortcuts },
    ];

    const sessionItems: PaletteAction[] = sessions.slice(0, 12).map((s) => ({
      id: `sess-${s.sessionId}`,
      label: s.title || 'untitled',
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
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const { mounted, phase } = usePresence(open, 130, 170);
  if (!mounted) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = items[activeIdx];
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
            placeholder="fzf commands & sessions…"
          />
          <span className="keycap">ESC</span>
        </div>

        <div className="palette-list">
          {items.length === 0 ? (
            <div style={{ padding: '14px 10px', fontSize: 11.5, color: 'var(--fg-dim)', textAlign: 'center' }}>
              (0 matches)
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className="palette-item"
                data-active={idx === activeIdx}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
              >
                <span className="palette-item-left">
                  <span style={{ fontWeight: 700 }}>{idx === activeIdx ? '❯' : ' '}</span>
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
