import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePresence, useRetainedValue } from '../hooks/usePresence';
import { useI18n } from '../i18n';
import type { TranscriptEntry } from '../types/acp';
import { PaneLock } from './AmbientFx';

type UserPrompt = Extract<TranscriptEntry, { kind: 'user' }>;

interface PromptNavigatorProps {
  prompts: UserPrompt[];
  currentId?: string;
  shortcutsEnabled: boolean;
  onJump: (id: string) => void;
}

function snippet(prompt: UserPrompt) {
  const source =
    prompt.text.trim() || prompt.attachments?.map((file) => file.name).join(', ') || 'Attachment-only prompt';
  const text = source.slice(0, 260).replace(/\s+/g, ' ');
  return source.length > 260 ? text + '…' : text;
}

function normalizeQuery(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function padIdx(n: number, total: number): string {
  const width = Math.max(2, String(total).length);
  return String(n).padStart(width, '0');
}

export const PromptNavigator = React.memo(
  function PromptNavigator({ prompts, currentId, shortcutsEnabled, onJump }: PromptNavigatorProps) {
    const { tr } = useI18n();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [selectedResult, setSelectedResult] = useState(0);
    const [preview, setPreview] = useState<{ index: number; top: number } | null>(null);
    const navRef = useRef<HTMLElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const markersRef = useRef<HTMLDivElement>(null);
    const returnFocus = useRef<HTMLElement | null>(null);
    const listId = useId();
    const snippets = useMemo(() => prompts.map(snippet), [prompts]);
    const currentIndex = prompts.findIndex((prompt) => prompt.id === currentId);
    const tabStop = currentIndex < 0 ? prompts.length - 1 : currentIndex;
    const filter = normalizeQuery(query);
    const results = useMemo(() => {
      if (!open) return [];
      const matches: number[] = [];
      for (let index = prompts.length - 1; index >= 0; index--) {
        const { text, attachments } = prompts[index];
        if (
          !filter ||
          normalizeQuery(text).includes(filter) ||
          attachments?.some((file) => normalizeQuery(file.name).includes(filter))
        ) {
          matches.push(index);
        }
      }
      return matches;
    }, [filter, open, prompts]);
    const resultIndex = Math.min(selectedResult, results.length - 1);
    const selectedOptionId = resultIndex < 0 ? undefined : listId + '-' + results[resultIndex];

    const showIndex = useCallback(() => {
      const focused = document.activeElement;
      returnFocus.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
      setPreview(null);
      setQuery('');
      setSelectedResult(0);
      setOpen(true);
    }, []);

    const hideIndex = useCallback((restoreFocus: boolean) => {
      setOpen(false);
      if (restoreFocus) {
        const target = returnFocus.current?.isConnected ? returnFocus.current : triggerRef.current;
        target?.focus({ preventScroll: true });
      }
      returnFocus.current = null;
    }, []);

    useEffect(() => {
      if (!shortcutsEnabled) {
        hideIndex(false);
        setPreview(null);
        return;
      }
      function onKey(event: KeyboardEvent) {
        if (
          event.defaultPrevented ||
          event.repeat ||
          event.shiftKey ||
          event.altKey ||
          !(event.metaKey || event.ctrlKey) ||
          event.key.toLowerCase() !== 'j'
        ) {
          return;
        }
        event.preventDefault();
        if (open) hideIndex(true);
        else showIndex();
      }
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [shortcutsEnabled, open, hideIndex, showIndex]);

    useEffect(() => {
      if (!open) return;
      function outside(event: PointerEvent) {
        if (event.target instanceof Node && !navRef.current?.contains(event.target)) hideIndex(false);
      }
      document.addEventListener('pointerdown', outside);
      return () => document.removeEventListener('pointerdown', outside);
    }, [open, hideIndex]);

    useLayoutEffect(() => {
      markersRef.current?.children[tabStop]?.scrollIntoView({ block: 'nearest' });
    }, [tabStop]);

    useLayoutEffect(() => {
      if (selectedOptionId) document.getElementById(selectedOptionId)?.scrollIntoView({ block: 'nearest' });
    }, [selectedOptionId]);

    function jump(index: number) {
      setPreview(null);
      hideIndex(false);
      onJump(prompts[index].id);
    }

    function showPreview(index: number, button: HTMLButtonElement) {
      if (open || !navRef.current) return;
      const rect = button.getBoundingClientRect();
      setPreview({ index, top: rect.top + rect.height / 2 - navRef.current.getBoundingClientRect().top });
    }

    const totalLabel = padIdx(prompts.length, prompts.length);
    const indexPresence = usePresence(open, 125, 165);
    const activePreview = preview && !open ? preview : null;
    const previewPresence = usePresence(Boolean(activePreview), 105, 135);
    const shownPreview = useRetainedValue(activePreview, previewPresence.mounted);

    return (
      <nav
        ref={navRef}
        className="prompt-nav"
        aria-label="Prompt navigation"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) hideIndex(false);
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          className="prompt-index-trigger"
          aria-label="Open prompt index"
          aria-keyshortcuts="Meta+J Control+J"
          aria-haspopup="dialog"
          aria-expanded={open}
          title={tr('Jump to prompt (⌘J)', '跳转到提问 (⌘J)')}
          onClick={() => (open ? hideIndex(true) : showIndex())}
        >
          <span aria-hidden="true">≡</span>
        </button>

        <div ref={markersRef} className="prompt-nav-track" onScroll={() => setPreview(null)}>
          {prompts.map((prompt, index) => (
            <button
              key={prompt.id}
              type="button"
              className="prompt-marker"
              aria-label={`Prompt ${index + 1}: ${snippets[index]}`}
              aria-current={index === currentIndex ? 'location' : undefined}
              tabIndex={index === tabStop ? 0 : -1}
              onPointerEnter={(event) => showPreview(index, event.currentTarget)}
              onPointerLeave={() => setPreview(null)}
              onFocus={(event) => showPreview(index, event.currentTarget)}
              onBlur={() => setPreview(null)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                const next = event.key === 'ArrowUp' ? index - 1 : index + 1;
                (markersRef.current?.children[next] as HTMLButtonElement | undefined)?.focus();
              }}
              onClick={() => jump(index)}
            />
          ))}
        </div>

        <span className="prompt-nav-count tabular" aria-hidden="true" title={`${prompts.length} prompts (⌘J)`}>
          {totalLabel}
        </span>

        {previewPresence.mounted && shownPreview && (
          <div
            className="prompt-nav-preview tty-popup"
            data-presence={previewPresence.phase}
            role="tooltip"
            style={{ '--preview-y': `${shownPreview.top}px` } as React.CSSProperties}
          >
            <div className="prompt-preview-head tabular">
              <span className="prompt-preview-tag">
                [{padIdx(shownPreview.index + 1, prompts.length)}/{totalLabel}] ❯
              </span>
              {shownPreview.index === currentIndex && (
                <span className="prompt-preview-current">{tr('● current', '● 当前')}</span>
              )}
            </div>
            <div className="prompt-preview-text">{snippets[shownPreview.index]}</div>
          </div>
        )}

        {indexPresence.mounted && (
          <div
            className="prompt-index tty-popup"
            data-presence={indexPresence.phase}
            role="dialog"
            aria-label="Jump to prompt"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              hideIndex(true);
            }}
          >
            <PaneLock />
            <div className="prompt-index-header">
              <span className="prompt-index-caret" aria-hidden="true">
                ❯
              </span>
              <input
                autoFocus
                type="text"
                role="combobox"
                aria-label="Filter prompts"
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={selectedOptionId}
                placeholder={tr('fzf prompts…', '搜索历史提问…')}
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setSelectedResult(0);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || resultIndex < 0) return;
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    const delta = event.key === 'ArrowUp' ? -1 : 1;
                    setSelectedResult(Math.min(results.length - 1, Math.max(0, resultIndex + delta)));
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    jump(results[resultIndex]);
                  }
                }}
              />
              <button
                type="button"
                className="quiet-link prompt-index-close"
                aria-label="Close prompt index"
                onClick={() => hideIndex(true)}
              >
                [esc]
              </button>
            </div>

            <div className="prompt-index-meta tabular">
              <span>
                {filter
                  ? tr(`MATCH · ${results.length}/${prompts.length}`, `匹配 · ${results.length}/${prompts.length}`)
                  : tr(`PROMPTS · ${prompts.length}`, `提问记录 · ${prompts.length}`)}
              </span>
              <span className="prompt-index-hint">{tr('↑↓ move · ↵ jump · ⌘J', '↑↓ 移动 · ↵ 跳转 · ⌘J')}</span>
            </div>

            <div className="prompt-index-results" id={listId} role="listbox" aria-label="Matching prompts">
              {results.map((index, position) => {
                const isSelected = position === resultIndex;
                const isCurrent = index === currentIndex;
                return (
                  <button
                    key={prompts[index].id}
                    id={listId + '-' + index}
                    role="option"
                    type="button"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-current={isCurrent ? 'true' : undefined}
                    className="prompt-index-option"
                    onMouseEnter={() => setSelectedResult(position)}
                    onClick={() => jump(index)}
                  >
                    <span className="prompt-index-arrow" aria-hidden="true">
                      {isSelected ? '❯' : ' '}
                    </span>
                    <span className="prompt-index-number tabular">
                      [{padIdx(index + 1, prompts.length)}]
                    </span>
                    <span className="prompt-index-text">{snippets[index]}</span>
                    {isCurrent && (
                      <span className="prompt-index-tail" aria-hidden="true">
                        ●
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {results.length === 0 && (
              <p className="prompt-index-empty" role="status">
                {tr('(0 matching prompts)', '（无匹配的提问）')}
              </p>
            )}
          </div>
        )}
      </nav>
    );
  },
  (before, after) =>
    before.currentId === after.currentId &&
    before.shortcutsEnabled === after.shortcutsEnabled &&
    before.onJump === after.onJump &&
    before.prompts.length === after.prompts.length &&
    before.prompts.every((prompt, index) => prompt === after.prompts[index])
);
