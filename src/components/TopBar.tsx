import React from 'react';
import type { ThemeId } from '../types/acp';

interface TopBarProps {
  theme?: ThemeId;
  acpReady: boolean;
  isStreaming: boolean;
  cwd: string;
  isStandalone?: boolean;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  leftMotionEpoch?: number;
  rightMotionEpoch?: number;
  onToggleSidebar: () => void;
  onPickFolder: () => void;
  onToggleInspector: () => void;
  onOpenPalette: () => void;
}

function SidebarFoldButton({ side, expanded, motionEpoch = 0, onToggle }: {
  side: 'left' | 'right';
  expanded: boolean;
  motionEpoch?: number;
  onToggle: () => void;
}) {
  const action = expanded ? 'Fold' : 'Unfold';
  const label = `${action} ${side} sidebar`;
  const pointsLeft = expanded ? side === 'left' : side === 'right';
  return (
    <button
      type="button"
      className="sidebar-fold-btn"
      data-side={side}
      data-state={expanded ? 'open' : 'folded'}
      aria-controls={side === 'left' ? 'sessions-sidebar' : 'inspector-sidebar'}
      aria-expanded={expanded}
      aria-label={label}
      title={side === 'left' ? label + ' (⌘B)' : label}
      onClick={onToggle}
    >
      <span
        key={motionEpoch}
        className="sidebar-fold-arrow"
        data-kick={motionEpoch > 0 ? (expanded ? 'open' : 'fold') : 'idle'}
        aria-hidden="true"
      >
        {pointsLeft ? '‹' : '›'}
      </span>
      <span className="sidebar-fold-label">{action.toLowerCase()}</span>
    </button>
  );
}

export const TopBar: React.FC<TopBarProps> = ({
  theme = 'obsidian-amber',
  acpReady,
  isStreaming,
  cwd,
  isStandalone = false,
  sidebarCollapsed,
  inspectorOpen,
  leftMotionEpoch = 0,
  rightMotionEpoch = 0,
  onToggleSidebar,
  onPickFolder,
  onToggleInspector,
  onOpenPalette,
}) => {
  const rawShortCwd = cwd.replace(/^\/Users\/[^/]+/, '~');
  const cwdParts = rawShortCwd.split('/').filter(Boolean);
  const shortCwd = isStandalone
    ? 'standalone (isolated)'
    : rawShortCwd.length > 38 && cwdParts.length > 2
      ? `${cwdParts[0]}/…/${cwdParts.slice(-2).join('/')}`
      : rawShortCwd;

  return (
    <header className="tui-topbar">
      <div className="topbar-left">
        <SidebarFoldButton
          side="left"
          expanded={!sidebarCollapsed}
          motionEpoch={leftMotionEpoch}
          onToggle={onToggleSidebar}
        />

        {theme === 'arasaka' && (
          <span className="arasaka-topbar-kicker" aria-hidden="true">
            <em>ARASAKA</em> // NEURAL DECK
          </span>
        )}

        <button
          type="button"
          className="topbar-cwd"
          data-standalone={isStandalone || undefined}
          onClick={onPickFolder}
          title={isStandalone ? 'Standalone isolated chat — click to open a workspace folder' : `Workspace: ${cwd} — click to switch folder`}
        >
          <span className="topbar-cwd-prefix">tty0:</span>
          <span className="topbar-cwd-text">{shortCwd}</span>
        </button>
      </div>

      <div className="topbar-right">
        <span
          className="quiet-seg-btn"
          data-active={acpReady}
          title={isStreaming ? 'Antigravity ACP streaming' : acpReady ? 'Connected to agy acp' : 'Connecting to agy acp…'}
        >
          <span
            className="tty-status-dot"
            data-state={isStreaming ? 'streaming' : acpReady ? 'ready' : 'offline'}
          />
          {theme === 'arasaka'
            ? isStreaming
              ? 'STREAMING'
              : acpReady
                ? 'LINK ACTIVE'
                : 'OFFLINE'
            : isStreaming
              ? 'busy'
              : acpReady
                ? 'agy'
                : 'offline'}
        </span>

        <button
          type="button"
          className="quiet-link"
          onClick={onOpenPalette}
          title="Command Palette — themes, CRT, diff, usage, shortcuts (Cmd+K)"
        >
          ^K
        </button>
        <SidebarFoldButton
          side="right"
          expanded={inspectorOpen}
          motionEpoch={rightMotionEpoch}
          onToggle={onToggleInspector}
        />
      </div>
    </header>
  );
};
