import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  formatVerbDuration,
  resolveVerbForTheme,
  type ThinkingVerb,
} from '../data/thinkingVerbs';
import type { ThemeId } from '../types/acp';
import { FoldBody } from './FoldBody';
import { BlossomSpinner, TerminalShimmerText } from './TerminalWidgets';

interface ThinkingBlockProps {
  id: string;
  text: string;
  startedAt: number;
  completedAt?: number;
  streaming?: boolean;
  verb?: ThinkingVerb;
  theme?: ThemeId;
  globalExpanded: boolean | null;
}

interface StreamSlice {
  id: number;
  text: string;
  newLine: boolean;
}

const LINE_SLICE_MIN = 48;
const LINE_SLICE_TARGET = 72;
const LINE_SLICE_MAX = 88;
const MAX_ANIMATED_SLICES = 48;

export function nextThinkingRevealEnd(text: string, shownLen: number): number {
  if (shownLen >= text.length) return text.length;
  const nl = text.indexOf('\n', shownLen);
  if (nl !== -1 && nl - shownLen <= LINE_SLICE_MAX) {
    let end = nl + 1;
    // Consume an immediate blank paragraph separator with the line so we don't stall on an empty tick.
    if (text[end] === '\n') end += 1;
    return end;
  }
  if (text.length - shownLen <= LINE_SLICE_MAX) {
    return text.length;
  }
  const targetEnd = Math.min(text.length, shownLen + LINE_SLICE_TARGET);
  const minEnd = shownLen + LINE_SLICE_MIN;
  for (let i = targetEnd; i >= minEnd; i--) {
    if (/\s/.test(text[i])) return i + 1;
  }
  const maxEnd = Math.min(text.length, shownLen + LINE_SLICE_MAX);
  for (let i = targetEnd + 1; i < maxEnd; i++) {
    if (/\s/.test(text[i])) return i + 1;
  }
  return targetEnd;
}

function thinkingStepDelayMs(remainingChars: number): number {
  const approxLines = Math.max(1, Math.ceil(remainingChars / LINE_SLICE_TARGET));
  if (approxLines <= 4) return 42;
  if (approxLines <= 12) return 30;
  if (approxLines <= 24) return 20;
  return 16;
}

function shouldAnimateThinkingStream(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if (document.querySelector('.app-shell')?.getAttribute('data-fx') === 'off') return false;
  return true;
}

export const ThinkingBlock = React.memo(({
  id,
  text,
  startedAt,
  completedAt,
  streaming = false,
  verb,
  theme,
  globalExpanded,
}: ThinkingBlockProps) => {
  const [open, setOpen] = useState(streaming);
  const [elapsedMs, setElapsedMs] = useState<number | null>(() => {
    if (completedAt !== undefined) return Math.max(0, completedAt - startedAt);
    if (streaming) return Math.max(0, Date.now() - startedAt);
    return null;
  });
  const prevStreamingRef = useRef(streaming);
  const previousGlobalExpanded = useRef(globalExpanded);
  const textRef = useRef(text);
  textRef.current = text;
  const revealTimerRef = useRef<number | null>(null);

  // Live CLI line-by-line reveal state (only active while streaming)
  const sliceSeqRef = useRef(0);
  const [streamState, setStreamState] = useState<{
    shownLen: number;
    settledPrefix: string;
    slices: StreamSlice[];
  }>(() => {
    if (!streaming || !text || !shouldAnimateThinkingStream()) {
      return { shownLen: text.length, settledPrefix: text, slices: [] };
    }
    const firstEnd = nextThinkingRevealEnd(text, 0);
    return {
      shownLen: firstEnd,
      settledPrefix: '',
      slices: [{ id: ++sliceSeqRef.current, text: text.slice(0, firstEnd), newLine: true }],
    };
  });

  // Smart bottom-follow state inside .thinking-content
  const contentRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  const lastPinnedTopRef = useRef(0);

  const resolvedVerb = useMemo(() => resolveVerbForTheme(verb, id, theme), [verb, id, theme]);

  useEffect(() => {
    if (globalExpanded !== previousGlobalExpanded.current && globalExpanded !== null) {
      setOpen(globalExpanded);
    }
    previousGlobalExpanded.current = globalExpanded;
  }, [globalExpanded]);

  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = streaming;

    if (streaming) {
      followRef.current = true;
      setOpen(true);
      setElapsedMs(Math.max(0, Date.now() - startedAt));
      const timer = window.setInterval(() => {
        setElapsedMs(Math.max(0, Date.now() - startedAt));
      }, 100);
      return () => window.clearInterval(timer);
    }
    if (wasStreaming) {
      setOpen(false);
    }
    if (completedAt !== undefined) {
      setElapsedMs(Math.max(100, completedAt - startedAt));
    } else if (wasStreaming) {
      setElapsedMs(Math.max(100, Date.now() - startedAt));
    }
  }, [streaming, startedAt, completedAt]);

  // Ensure any active line-reveal timer is cleared on unmount.
  useEffect(() => {
    return () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, []);

  const releaseNextSlice = useCallback(() => {
    setStreamState((prev) => {
      const latestText = textRef.current;
      if (prev.shownLen >= latestText.length) return prev;
      const nextEnd = nextThinkingRevealEnd(latestText, prev.shownLen);
      const chunk = latestText.slice(prev.shownLen, nextEnd);
      if (!chunk) return { ...prev, shownLen: nextEnd };
      const startsLine = prev.shownLen === 0 || latestText[prev.shownLen - 1] === '\n';
      const nextSlices = [...prev.slices, { id: ++sliceSeqRef.current, text: chunk, newLine: startsLine }];
      let settledPrefix = prev.settledPrefix;
      while (nextSlices.length > MAX_ANIMATED_SLICES) {
        settledPrefix += nextSlices.shift()!.text;
      }
      return {
        shownLen: nextEnd,
        settledPrefix,
        slices: nextSlices,
      };
    });
  }, []);

  // Pace incoming thinking text out line-by-line like CLI stdout while streaming.
  // Keep a single in-flight timer driven by textRef so rapid chunks never starve reveal ticks.
  useEffect(() => {
    if (!streaming || !shouldAnimateThinkingStream()) {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      setStreamState((prev) =>
        prev.shownLen === text.length && prev.slices.length === 0 && prev.settledPrefix === text
          ? prev
          : { shownLen: text.length, settledPrefix: text, slices: [] },
      );
      return;
    }

    if (text.length < streamState.shownLen) {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      setStreamState({ shownLen: text.length, settledPrefix: text, slices: [] });
      return;
    }

    if (streamState.shownLen >= text.length) return;

    // Emit the very first line immediately so there is zero blank delay.
    if (streamState.shownLen === 0 && text.length > 0) {
      releaseNextSlice();
      return;
    }

    if (revealTimerRef.current !== null) return;

    const delay = thinkingStepDelayMs(text.length - streamState.shownLen);
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      releaseNextSlice();
    }, delay);
  }, [streaming, text, streamState.shownLen, releaseNextSlice]);

  const pinToBottom = useCallback(() => {
    const el = contentRef.current;
    if (!el || !open || !streaming || !followRef.current) return;
    el.scrollTop = el.scrollHeight;
    lastPinnedTopRef.current = el.scrollTop;
  }, [open, streaming]);

  // Keep scrolled to the live bottom whenever new lines appear while following.
  useLayoutEffect(() => {
    pinToBottom();
  }, [pinToBottom, streamState.shownLen, text]);

  // Re-pin while FoldBody finishes opening or container width/height changes during streaming.
  useEffect(() => {
    const el = contentRef.current;
    if (!el || !open || !streaming || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      pinToBottom();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, streaming, pinToBottom]);

  const handleContentScroll = useCallback(() => {
    const el = contentRef.current;
    if (!el) return;
    const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (remaining <= 12) {
      followRef.current = true;
      lastPinnedTopRef.current = el.scrollTop;
      return;
    }
    // Growth below a pinned reader creates a temporary gap without moving scrollTop upward.
    if (followRef.current && el.scrollTop >= lastPinnedTopRef.current - 4) {
      return;
    }
    followRef.current = false;
  }, []);

  const duration = elapsedMs !== null ? formatVerbDuration(elapsedMs) : null;
  const lineCount = useMemo(() => !open && text ? text.split('\n').filter((l) => l.trim()).length : 0, [open, text]);

  return (
    <div className="tui-thinking tty-entry">
      <button
        type="button"
        className="thinking-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="thinking-chevron" data-open={open} aria-hidden="true">▸</span>
        {streaming ? (
          <>
            <BlossomSpinner />
            <TerminalShimmerText text={`${resolvedVerb.active}…`} />
            {duration && (
              <span className="tabular" style={{ color: 'var(--fg-dim)' }}>
                ({duration})
              </span>
            )}
          </>
        ) : (
          <>
            <span style={{ color: 'var(--fg-secondary)', fontWeight: 600 }}>
              {duration ? `${resolvedVerb.past} for ${duration}` : resolvedVerb.past}
            </span>
            {!open && lineCount > 0 && (
              <span className="tabular" style={{ color: 'var(--fg-dim)' }}>
                · {lineCount}L
              </span>
            )}
          </>
        )}
      </button>

      <FoldBody open={open}>
        <div className="thinking-body-wrap">
          <div className="thinking-rail" data-streaming={streaming || undefined} aria-hidden="true" />
          <div
            ref={contentRef}
            className="thinking-content"
            data-streaming={streaming || undefined}
            onScroll={handleContentScroll}
          >
            {streaming && streamState.slices.length > 0 ? (
              <>
                {streamState.settledPrefix}
                {streamState.slices.map((slice) => (
                  <span
                    key={slice.id}
                    className="thinking-stream-line"
                    data-newline={slice.newLine || undefined}
                  >
                    {slice.text}
                  </span>
                ))}
              </>
            ) : (
              text
            )}
            {streaming && <span className="stream-cursor" aria-hidden="true" />}
          </div>
        </div>
      </FoldBody>
    </div>
  );
});
