import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  formatVerbDuration,
  pickVerbForId,
  type ThinkingVerb,
} from '../data/thinkingVerbs';
import { FoldBody } from './FoldBody';
import { BlossomSpinner, TerminalShimmerText } from './TerminalWidgets';

interface ThinkingBlockProps {
  id: string;
  text: string;
  startedAt: number;
  completedAt?: number;
  streaming?: boolean;
  verb?: ThinkingVerb;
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
  globalExpanded,
}: ThinkingBlockProps) => {
  const [open, setOpen] = useState(streaming);
  const [elapsedMs, setElapsedMs] = useState(() => (completedAt ?? Date.now()) - startedAt);
  const prevStreamingRef = useRef(streaming);
  const previousGlobalExpanded = useRef(globalExpanded);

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

  const resolvedVerb = useMemo(() => verb ?? pickVerbForId(id), [verb, id]);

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
      const timer = window.setInterval(() => {
        setElapsedMs(Date.now() - startedAt);
      }, 100);
      return () => window.clearInterval(timer);
    }
    if (wasStreaming) {
      setOpen(false);
    }
    if (completedAt) {
      setElapsedMs(Math.max(100, completedAt - startedAt));
    }
  }, [streaming, startedAt, completedAt]);

  // Pace incoming thinking text out line-by-line like CLI stdout while streaming.
  useEffect(() => {
    if (!streaming || !shouldAnimateThinkingStream()) {
      setStreamState((prev) =>
        prev.shownLen === text.length && prev.slices.length === 0 && prev.settledPrefix === text
          ? prev
          : { shownLen: text.length, settledPrefix: text, slices: [] },
      );
      return;
    }

    if (text.length < streamState.shownLen) {
      setStreamState({ shownLen: text.length, settledPrefix: text, slices: [] });
      return;
    }

    if (streamState.shownLen >= text.length) return;

    const releaseNextSlice = () => {
      setStreamState((prev) => {
        if (prev.shownLen >= text.length) return prev;
        const nextEnd = nextThinkingRevealEnd(text, prev.shownLen);
        const chunk = text.slice(prev.shownLen, nextEnd);
        if (!chunk) return { ...prev, shownLen: nextEnd };
        const startsLine = prev.shownLen === 0 || text[prev.shownLen - 1] === '\n';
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
    };

    // Emit the very first line immediately so there is zero blank delay.
    if (streamState.shownLen === 0 && text.length > 0) {
      releaseNextSlice();
      return;
    }

    const delay = thinkingStepDelayMs(text.length - streamState.shownLen);
    const timer = window.setTimeout(releaseNextSlice, delay);
    return () => window.clearTimeout(timer);
  }, [streaming, text, streamState.shownLen]);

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

  const duration = formatVerbDuration(elapsedMs);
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
            <span className="tabular" style={{ color: 'var(--fg-dim)' }}>
              ({duration})
            </span>
          </>
        ) : (
          <>
            <span style={{ color: 'var(--fg-secondary)', fontWeight: 600 }}>
              {resolvedVerb.past} for {duration}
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
