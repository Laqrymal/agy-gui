import React, { useEffect, useRef } from 'react';
import { classifySlashCommand, slashCommandBadgeMeta } from '../data/commands';
import type { PresencePhase } from '../hooks/usePresence';
import { localizeCommandDescription, useI18n } from '../i18n';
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
  const { locale, tr } = useI18n();
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, commands.length]);

  if (commands.length === 0) return null;

  return (
    <div className="tui-floating-menu tty-popup" data-presence={presence} role="listbox" aria-label="Slash commands">
      <div className="floating-menu-head">
        <span>{tr(`── / COMMANDS & SKILLS (${commands.length})`, `── / 命令与技能 (${commands.length})`)}</span>
        <span>{tr('↑↓ move · ↵/Tab pick · Esc close', '↑↓ 移动 · ↵/Tab 选择 · Esc 关闭')}</span>
      </div>
      <div ref={listRef} className="floating-menu-list">
        {commands.map((cmd, idx) => {
          const kind = classifySlashCommand(cmd);
          const badge = slashCommandBadgeMeta(kind);
          return (
            <button
              key={`${cmd.source || 'acp'}-${cmd.name}`}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className="floating-menu-item"
              data-active={idx === activeIndex}
              data-kind={kind}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(cmd);
              }}
            >
              <span className="menu-cmd-name">
                {idx === activeIndex ? '❯ ' : '  '}/{cmd.name}
              </span>
              <span className="menu-cmd-desc">{localizeCommandDescription(cmd.name, cmd.description, locale)}</span>
              <span className="menu-badge" data-kind={kind}>
                <span className="menu-badge-glyph" aria-hidden="true">{badge.glyph}</span>
                <span>{badge.label}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
