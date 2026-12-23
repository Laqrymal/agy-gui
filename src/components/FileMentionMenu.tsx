import React, { useEffect, useRef } from 'react';
import type { PresencePhase } from '../hooks/usePresence';
import { useI18n } from '../i18n';
import type { WorkspaceFileEntry } from '../types/acp';

interface FileMentionMenuProps {
  files: WorkspaceFileEntry[];
  loading: boolean;
  activeIndex: number;
  presence?: PresencePhase;
  onSelect: (file: WorkspaceFileEntry) => void;
  onHover: (idx: number) => void;
  onDismiss?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}K`;
}

export const FileMentionMenu: React.FC<FileMentionMenuProps> = ({
  files,
  loading,
  activeIndex,
  presence = 'open',
  onSelect,
  onHover,
  onDismiss,
}) => {
  const { tr } = useI18n();
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <div
      className="tui-floating-menu tty-popup"
      data-presence={presence}
      role="listbox"
      aria-label="Workspace files"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onDismiss?.();
        }
      }}
    >
      <div className="floating-menu-head">
        <span>{tr('── @ ATTACH FILE', '── @ 附加文件')}</span>
        <span>{loading ? tr('scanning…', '扫描中…') : tr(`${files.length} files`, `${files.length} 个文件`)}</span>
      </div>
      <div ref={listRef} className="floating-menu-list">
        {files.length === 0 ? (
          <div style={{ padding: '8px 10px', fontSize: 11.5, color: 'var(--fg-dim)' }}>
            {loading ? tr('scanning workspace tree…', '正在扫描工作区目录…') : tr('(0 matching files)', '（未找到匹配文件）')}
          </div>
        ) : (
          files.slice(0, 12).map((file, idx) => (
            <button
              key={file.path}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className="floating-menu-item"
              data-active={idx === activeIndex}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(file);
              }}
            >
              <span className="menu-cmd-name">
                {idx === activeIndex ? '❯ ' : '  '}@{file.relativePath}
              </span>
              <span className="menu-badge tabular">{formatBytes(file.size)}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};
