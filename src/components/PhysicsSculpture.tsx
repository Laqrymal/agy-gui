import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ARASAKA_SCULPTURES } from '../data/arasakaSculptures';
import { COLS, PHYSICS_SCULPTURES, ROWS, type SculptureSpec } from '../data/physicsSculptures';
import type { ThemeId } from '../types/acp';
import { isAmbientMotionDisabled, isMotionDisabled, useAmbientMotionAllowed, useMotionAllowed } from './TerminalWidgets';

// One full Cytus scan turn: down (0 → 1, reveals next sculpture behind the line)
// + up (1 → 2, illuminates the complete sculpture back to the top).
// Every completed turn swaps to the next sculpture with zero drift.
const TURN_DURATION_MS = 14_000;
const STREAMING_SPEED_MULT = 1.15;
const MANUAL_WIPE_DURATION_MS = 850;
const TICK_MS = 55;

function buildShuffledDeck(length: number, avoidFirst?: number): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  if (avoidFirst !== undefined && arr[0] === avoidFirst && arr.length > 1) {
    [arr[0], arr[1]] = [arr[1], arr[0]];
  }
  return arr;
}

function isBlankCell(ch: string): boolean {
  return ch === ' ' || ch === '\u2800';
}

function blendScanWipe(fromLines: string[], toLines: string[], wipeRow: number): string[] {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    if (r < wipeRow) {
      out.push(toLines[r] || '');
    } else if (r > wipeRow) {
      out.push(fromLines[r] || '');
    } else {
      const a = fromLines[r] || '';
      const b = toLines[r] || '';
      const useBrailleBlank = a.includes('\u2800') || b.includes('\u2800');
      const blank = useBrailleBlank ? '\u2800' : ' ';
      const fadeDot = useBrailleBlank ? '\u2808' : '·';
      const scanDash = useBrailleBlank ? '\u2824' : '─';
      let row = '';
      for (let c = 0; c < COLS; c++) {
        const ca = a[c] ?? blank;
        const cb = b[c] ?? blank;
        if (!isBlankCell(cb)) {
          row += cb;
        } else if (!isBlankCell(ca)) {
          row += fadeDot;
        } else {
          row += c % 4 === 0 ? scanDash : blank;
        }
      }
      out.push(row);
    }
  }
  return out;
}

interface SculptureTickState {
  currentIndex: number;
  prevIndex: number | null;
  /** Unified scan-line turn coordinate in [0, 2): 0→1 downward sweep, 1→2 upward return */
  turnPos: number;
  phase: number;
  excited: number;
}

interface PhysicsSculptureProps {
  theme?: ThemeId;
  isStreaming: boolean;
  advanceSignal: number;
  onActiveSpecChange?: (spec: SculptureSpec) => void;
}

export const PhysicsSculpture = React.memo(({
  theme = 'obsidian-amber',
  isStreaming,
  advanceSignal,
  onActiveSpecChange,
}: PhysicsSculptureProps) => {
  const isArasaka = theme === 'arasaka';
  const catalog = isArasaka ? ARASAKA_SCULPTURES : PHYSICS_SCULPTURES;
  const catalogLenRef = useRef(catalog.length);
  catalogLenRef.current = catalog.length;

  const [initialDeck] = useState(() => buildShuffledDeck(catalog.length));
  const deckRef = useRef(initialDeck);
  const deckPosRef = useRef(0);

  // Start on the upward showcase pass (turnPos = 1.1) so initial sculpture is whole,
  // then swaps smoothly on the very next downward pass when the scan line hits the top.
  const [state, setState] = useState<SculptureTickState>(() => ({
    currentIndex: deckRef.current[0],
    prevIndex: null,
    turnPos: 1.1,
    phase: 0.5,
    excited: 0,
  }));

  const prevArasakaRef = useRef(isArasaka);
  useEffect(() => {
    if (prevArasakaRef.current === isArasaka) return;
    prevArasakaRef.current = isArasaka;
    const fresh = buildShuffledDeck(catalog.length);
    if (isArasaka) {
      // Lead with the signature 3D Arasaka Crest when switching into ARASAKA
      const crestPos = fresh.indexOf(0);
      if (crestPos > 0) [fresh[0], fresh[crestPos]] = [fresh[crestPos], fresh[0]];
    }
    deckRef.current = fresh;
    deckPosRef.current = 0;
    setState((prev) => ({
      ...prev,
      currentIndex: fresh[0],
      prevIndex: null,
      turnPos: 1.1,
    }));
  }, [isArasaka, catalog.length]);

  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;

  // When triggered manually (click or /art), run a brisk downward wipe then resume normal turn cadence
  const fastWipeRef = useRef(false);
  const lastAdvanceSignalRef = useRef(advanceSignal);
  const motionAllowed = useMotionAllowed();
  const ambientMotionAllowed = useAmbientMotionAllowed();

  const pickNextFromDeck = useCallback((curr: number): number => {
    deckPosRef.current += 1;
    if (deckPosRef.current >= deckRef.current.length) {
      deckRef.current = buildShuffledDeck(catalogLenRef.current, curr);
      deckPosRef.current = 0;
    }
    return deckRef.current[deckPosRef.current];
  }, []);

  const triggerManualAdvance = useCallback(() => {
    const staticMode = isMotionDisabled();
    fastWipeRef.current = !staticMode && !isArasaka;
    setState((prev) => {
      const next = pickNextFromDeck(prev.currentIndex);
      if (staticMode || isArasaka) {
        return {
          ...prev,
          currentIndex: next,
          prevIndex: null,
          turnPos: 1.0,
        };
      }
      return {
        ...prev,
        prevIndex: prev.currentIndex,
        currentIndex: next,
        turnPos: 0,
      };
    });
  }, [pickNextFromDeck, isArasaka]);

  useEffect(() => {
    if (advanceSignal !== lastAdvanceSignalRef.current) {
      lastAdvanceSignalRef.current = advanceSignal;
      triggerManualAdvance();
    }
  }, [advanceSignal, triggerManualAdvance]);

  useEffect(() => {
    if (!ambientMotionAllowed) return;

    const id = window.setInterval(() => {
      if (isAmbientMotionDisabled()) return;
      setState((prev) => {
        const streaming = isStreamingRef.current;
        const targetExcited = streaming ? 1 : 0;
        const nextExcited = prev.excited + (targetExcited - prev.excited) * 0.12;
        const nextPhase = prev.phase + (streaming ? 0.042 : 0.022);

        // Advance turnPos in [0, 2): 1 full down+up turn = TURN_DURATION_MS
        const speedMult = streaming ? STREAMING_SPEED_MULT : 1;
        const deltaTurn = fastWipeRef.current
          ? TICK_MS / MANUAL_WIPE_DURATION_MS
          : (2 * TICK_MS * speedMult) / TURN_DURATION_MS;

        let nextTurnPos = prev.turnPos + deltaTurn;
        let nextCurrent = prev.currentIndex;
        let nextPrev = prev.prevIndex;

        // Downward pass completed (scan line reached bottom edge): reveal is 100% done
        if (prev.turnPos < 1 && nextTurnPos >= 1) {
          nextPrev = null;
          fastWipeRef.current = false;
        }

        // Full turn completed (scan line returned to top edge): swap to next sculpture
        if (nextTurnPos >= 2) {
          nextTurnPos -= 2;
          if (!pausedRef.current) {
            const nextIdx = pickNextFromDeck(nextCurrent);
            nextPrev = isArasaka ? null : nextCurrent;
            nextCurrent = nextIdx;
          }
        }

        return {
          currentIndex: nextCurrent,
          prevIndex: nextPrev,
          turnPos: nextTurnPos,
          phase: nextPhase,
          excited: nextExcited,
        };
      });
    }, TICK_MS);

    return () => window.clearInterval(id);
  }, [pickNextFromDeck, ambientMotionAllowed, isArasaka]);

  const currentSpec = catalog[state.currentIndex % catalog.length] ?? catalog[0];
  const prevSpec =
    state.prevIndex !== null ? (catalog[state.prevIndex % catalog.length] ?? null) : null;
  const isWiping = !isArasaka && prevSpec !== null && state.turnPos < 1;

  useEffect(() => {
    onActiveSpecChange?.(currentSpec);
  }, [currentSpec, onActiveSpecChange]);

  // Linear Cytus active scan-line quantized to exact ASCII character rows (0..ROWS-1)
  const scanNorm = state.turnPos < 1 ? state.turnPos : 2 - state.turnPos;
  const activeRow = Math.min(ROWS - 1, Math.max(0, Math.floor(scanNorm * ROWS)));
  const scanTopPct = ((activeRow + 0.5) / ROWS) * 100;
  const wipeRow = isWiping ? activeRow : ROWS;

  const lines = useMemo(() => {
    const toFrame = currentSpec.render(state.phase, state.excited);
    if (prevSpec && isWiping) {
      const fromFrame = prevSpec.render(state.phase, state.excited);
      return blendScanWipe(fromFrame, toFrame, wipeRow);
    }
    return toFrame;
  }, [currentSpec, prevSpec, isWiping, state.phase, state.excited, wipeRow]);

  return (
    <section
      className="observatory-open"
      aria-label={currentSpec.title}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <button
        type="button"
        className="sculpture-open-canvas"
        data-active={isStreaming}
        data-wiping={isWiping}
        onClick={triggerManualAdvance}
      >
        <div className="sculpture-stack" aria-hidden="true">
          {motionAllowed && !isArasaka && (
            <div className="cytus-scanline" style={{ top: `${scanTopPct}%` }}>
              <span className="cytus-scan-cap left">├</span>
              <span className="cytus-scan-beam" />
              <span className="cytus-scan-cap right">┤</span>
            </div>
          )}

          <pre key={isArasaka ? currentSpec.id : 'scan'} className="sculpture-pre">
            {lines.map((line, r) => {
              const dist = Math.abs(r - activeRow);
              const lit =
                !motionAllowed || isArasaka
                  ? 'base'
                  : dist === 0
                    ? 'peak'
                    : dist === 1
                      ? 'near'
                      : 'base';
              return (
                <span key={r} className="sculpture-row" data-lit={lit}>
                  {line}
                  {r < lines.length - 1 ? '\n' : ''}
                </span>
              );
            })}
          </pre>
        </div>
      </button>
    </section>
  );
});
