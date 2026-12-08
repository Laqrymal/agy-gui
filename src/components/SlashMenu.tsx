import React from 'react';
import type { PresencePhase } from '../hooks/usePresence';
import type { SlashCommandItem } from '../types/acp';

interface SlashMenuProps {
  commands: SlashCommandItem[];
  activeIndex: number;
  presence?: PresencePhase;
  onSelect: (cmd: SlashCommandItem) => void;
  onHover: (idx: number) => void;
}

export const SlashMenu: React.FC<SlashMenuProps> = ({
  commands,
  activeIndex,
  presence = 'open',
  onSelect,
  onHover,
}) => {
  if (commands.length === 0) return null;

  return (
    <div className="tui-floating-menu tty-popup" data-presence={presence} role="listbox" aria-label="Slash commands">
      <div className="floating-menu-head">
        <span>── / COMMANDS &amp; SKILLS ({commands.length})</span>
        <span>↑↓ move · Tab/↵ exec · Esc close</span>
      </div>
      <div className="floating-menu-list">
        {commands.slice(0, 14).map((cmd, idx) => (
          <button
            key={`${cmd.source || 'acp'}-${cmd.name}`}
            type="button"
            role="option"
            aria-selected={idx === activeIndex}
            className="floating-menu-item"
            data-active={idx === activeIndex}
            onMouseEnter={() => onHover(idx)}
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect(cmd);
            }}
          >
            <span className="menu-cmd-name">
              {idx === activeIndex ? '❯ ' : '  '}/{cmd.name}
            </span>
            <span className="menu-cmd-desc">{cmd.description}</span>
            <span className="menu-badge">{cmd.source === 'tui' ? 'TUI' : 'AGY'}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
