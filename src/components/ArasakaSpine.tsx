import React from 'react';
import { useI18n } from '../i18n';

interface ArasakaSpineProps {
  shortcutsActive: boolean;
  onToggleSidebar: () => void;
  onToggleShortcuts: () => void;
  onOpenSettings: () => void;
}

export const ArasakaSpine: React.FC<ArasakaSpineProps> = ({
  shortcutsActive,
  onToggleSidebar,
  onToggleShortcuts,
  onOpenSettings,
}) => {
  const { tr } = useI18n();
  return (
    <aside className="arasaka-spine" aria-label="Arasaka navigation spine">
      <button
        type="button"
        className="arasaka-spine-crest-btn"
        onClick={onToggleSidebar}
        title={tr('Toggle workspaces & sessions sidebar (⌘B)', '切换工作区与会话侧栏 (⌘B)')}
        aria-label="Toggle workspaces sidebar"
      >
        <svg className="arasaka-spine-crest" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <circle cx="14" cy="14" r="12.2" stroke="currentColor" strokeWidth="1.65" />
          <circle cx="14" cy="9.4" r="2.7" fill="currentColor" />
          <circle cx="8.6" cy="13.2" r="2.55" fill="currentColor" />
          <circle cx="19.4" cy="13.2" r="2.55" fill="currentColor" />
          <path
            d="M14 11.4V22.4M14 18.6L9.1 14.3M14 18.6L18.9 14.3"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="butt"
          />
        </svg>
      </button>

      <div className="arasaka-spine-fade" aria-hidden="true">
        <span className="arasaka-spine-bar b1" />
        <span className="arasaka-spine-bar b2" />
        <span className="arasaka-spine-bar b3" />
        <span className="arasaka-spine-bar b4" />
        <span className="arasaka-spine-bar b5" />
        <span className="arasaka-spine-bar b6" />
        <span className="arasaka-spine-thread" />
      </div>

      <div className="arasaka-spine-utils">
        <button
          type="button"
          className="arasaka-spine-util-btn"
          data-active={shortcutsActive}
          onClick={onToggleShortcuts}
          title={tr('Keyboard shortcuts (/shortcuts)', '键盘快捷键 (/shortcuts)')}
          aria-label="Toggle keyboard shortcuts"
        >
          ?
        </button>
        <button
          type="button"
          className="arasaka-spine-util-btn"
          onClick={onOpenSettings}
          title={tr('Open Antigravity Settings (⌘,)', '打开 Antigravity 设置 (⌘,)')}
          aria-label="Open settings"
        >
          ⌘,
        </button>
      </div>
    </aside>
  );
};
