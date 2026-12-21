import React from 'react';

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
  return (
    <aside className="arasaka-spine" aria-label="Arasaka navigation spine">
      <button
        type="button"
        className="arasaka-spine-crest-btn"
        onClick={onToggleSidebar}
        title="Toggle workspaces & sessions sidebar (⌘B)"
        aria-label="Toggle workspaces sidebar"
      >
        <svg className="arasaka-spine-crest" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <circle cx="14" cy="6.2" r="3.1" fill="currentColor" />
          <circle cx="7.4" cy="12.2" r="2.8" fill="currentColor" />
          <circle cx="20.6" cy="12.2" r="2.8" fill="currentColor" />
          <path
            d="M14 9.2V24M14 16.5L8.2 13.8M14 16.5L19.8 13.8M9 24H19"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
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

      <div className="arasaka-spine-kanji" aria-hidden="true">
        荒坂社
      </div>

      <div className="arasaka-spine-utils">
        <button
          type="button"
          className="arasaka-spine-util-btn"
          data-active={shortcutsActive}
          onClick={onToggleShortcuts}
          title="Keyboard shortcuts (/shortcuts)"
          aria-label="Toggle keyboard shortcuts"
        >
          ?
        </button>
        <button
          type="button"
          className="arasaka-spine-util-btn"
          onClick={onOpenSettings}
          title="Open Antigravity Settings (⌘,)"
          aria-label="Open settings"
        >
          ⌘,
        </button>
      </div>
    </aside>
  );
};
