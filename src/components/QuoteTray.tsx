import React, { useEffect, useRef, useState } from 'react';
import { isInstantMotion } from '../hooks/usePresence';
import { useI18n } from '../i18n';
import type { QuoteItem } from '../types/acp';
import { TexInlineText } from './MessageBlock';

interface QuoteTrayProps {
  quotes: QuoteItem[];
  focusQuoteId: string | null;
  onFocusHandled: () => void;
  onUpdateComment: (id: string, comment: string) => void;
  onRemoveQuote: (id: string) => void;
  onClearQuotes: () => void;
  onSubmit: () => void;
  onFocusMainInput: () => void;
  isStreaming: boolean;
}

export const QuoteTray: React.FC<QuoteTrayProps> = ({
  quotes,
  focusQuoteId,
  onFocusHandled,
  onUpdateComment,
  onRemoveQuote,
  onClearQuotes,
  onSubmit,
  onFocusMainInput,
  isStreaming,
}) => {
  const { tr } = useI18n();
  const commentRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [composingId, setComposingId] = useState<string | null>(null);
  const [killingIds, setKillingIds] = useState<Set<string>>(() => new Set());
  const [clearingAll, setClearingAll] = useState(false);
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  const handleKillQuote = (id: string) => {
    if (isInstantMotion()) {
      onRemoveQuote(id);
      return;
    }
    if (killingIds.has(id)) return;
    setKillingIds((prev) => new Set(prev).add(id));
    const t = window.setTimeout(() => {
      timersRef.current.delete(t);
      setKillingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      onRemoveQuote(id);
    }, 145);
    timersRef.current.add(t);
  };

  const handleKillAll = () => {
    if (isInstantMotion()) {
      onClearQuotes();
      return;
    }
    if (clearingAll) return;
    setClearingAll(true);
    const t = window.setTimeout(() => {
      timersRef.current.delete(t);
      setClearingAll(false);
      onClearQuotes();
    }, 145);
    timersRef.current.add(t);
  };

  useEffect(() => {
    if (!focusQuoteId) return;
    const el = commentRefs.current.get(focusQuoteId);
    if (el) {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
      onFocusHandled();
    }
  }, [focusQuoteId, quotes, onFocusHandled]);

  if (quotes.length === 0) return null;

  return (
    <div
      className="dock-quotes tty-line-box"
      data-killing={clearingAll || undefined}
      role="region"
      aria-label="Quoted excerpts"
    >
      <div className="dock-quotes-head">
        <span className="dock-quotes-label tabular">
          <span className="dock-quotes-glyph" aria-hidden="true">❝</span>
          {tr(`${quotes.length} ${quotes.length === 1 ? 'QUOTE' : 'QUOTES'}`, `${quotes.length} 条引用`)}
        </span>
        {quotes.length > 1 && (
          <button
            type="button"
            className="quiet-link dock-quotes-clear"
            onClick={handleKillAll}
          >
            {tr('[clear all]', '[清空全部]')}
          </button>
        )}
      </div>

      <div className="dock-quotes-list">
        {quotes.map((quote, idx) => {
          const isLong = quote.text.length > 180 || quote.text.split('\n').length > 3;
          const isExpanded = Boolean(expanded[quote.id]);

          return (
            <div
              key={quote.id}
              className="dock-quote-card tty-line-insert"
              data-killing={killingIds.has(quote.id) || clearingAll || undefined}
            >
              <div className="dock-quote-excerpt-row">
                <span className="dock-quote-index tabular">[{idx + 1}]</span>
                <div
                  className="dock-quote-excerpt"
                  data-expanded={isExpanded}
                >
                  <TexInlineText text={quote.text} />
                </div>
                <div className="dock-quote-actions">
                  {isLong && (
                    <button
                      type="button"
                      className="dock-quote-action-btn"
                      onClick={() =>
                        setExpanded((prev) => ({ ...prev, [quote.id]: !prev[quote.id] }))
                      }
                      title={isExpanded ? tr('Collapse quoted text', '收起引用内容') : tr('Expand quoted text', '展开引用内容')}
                    >
                      {isExpanded ? '[-]' : '[+]'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="dock-quote-remove"
                    onClick={() => handleKillQuote(quote.id)}
                    aria-label={`Remove quote ${idx + 1}`}
                    title={tr('Remove quote', '移除引用')}
                  >
                    ×
                  </button>
                </div>
              </div>

              <div className="dock-quote-comment-row">
                <span className="dock-quote-elbow" aria-hidden="true">↳</span>
                <textarea
                  ref={(el) => {
                    if (el) commentRefs.current.set(quote.id, el);
                    else commentRefs.current.delete(quote.id);
                  }}
                  className="dock-quote-comment-input"
                  rows={1}
                  value={quote.comment}
                  placeholder={
                    idx === 0
                      ? tr('Add comment for this quote… (Enter to send · Shift+Enter newline)', '为这条引用添加批注…（Enter 发送 · Shift+Enter 换行）')
                      : tr('Add comment for this quote…', '为这条引用添加批注…')
                  }
                  aria-label={`Comment for quote ${idx + 1}`}
                  onChange={(e) => onUpdateComment(quote.id, e.currentTarget.value)}
                  onCompositionStart={() => setComposingId(quote.id)}
                  onCompositionEnd={() => setComposingId(null)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || composingId === quote.id || e.keyCode === 229) {
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      onSubmit();
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      onFocusMainInput();
                    }
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
