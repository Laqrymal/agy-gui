import React, { useCallback, useEffect, useRef, useState } from 'react';

/* ==========================================================================
   Ambient tap feedback, pane accents, and the once-per-session boot sequence.
   All visuals live in styles/fx.css — this file only drives state.
   ========================================================================== */

export type FxLevel = 'full' | 'calm' | 'off';
export const FX_LEVELS: FxLevel[] = ['full', 'calm', 'off'];

const BOOT_FLAG = 'agy.booted';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface TapMark {
  id: number;
  x: number;
  y: number;
}

/** Fixed, pointer-transparent layers shared by the whole window. */
export const AmbientFxLayer: React.FC<{ level: FxLevel }> = ({ level }) => {
  const [taps, setTaps] = useState<TapMark[]>([]);
  const tapSeq = useRef(0);

  // Cytus tap judgement on every click (full level only)
  useEffect(() => {
    if (level !== 'full' || prefersReducedMotion()) return;
    const timers = new Set<number>();

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const id = ++tapSeq.current;
      setTaps((prev) => [...prev.slice(-3), { id, x: e.clientX, y: e.clientY }]);
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setTaps((prev) => prev.filter((t) => t.id !== id));
      }, 620);
      timers.add(timer);
    };

    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown);
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, [level]);

  return (
    <>
      {taps.map((t) => (
        <span key={t.id} className="fx-tap" style={{ left: t.x, top: t.y }} aria-hidden="true">
          <span className="cytus-ring" />
          <span className="cytus-ring-echo" />
          <span className="fx-tap-cross" />
        </span>
      ))}
    </>
  );
};

/** Cytus lock-on corner brackets — drop inside any positioned pane. */
export const PaneLock: React.FC = () => <span className="fx-lock" aria-hidden="true" />;

/* --------------------------------------------------------------------------
   Boot sequence — CRT power-on and POST lines
   -------------------------------------------------------------------------- */

type BootPhase = 'power' | 'post' | 'done';

const THEME_LABEL: Record<string, string> = {
  'obsidian-amber': 'obsidian amber',
  'chalkboard-light': 'paper teletype',
  arasaka: 'arasaka monolith',
};

const BAR_CELLS = 30;

interface BootSequenceProps {
  theme: string;
  cwd: string;
  replaySignal: number;
  enabled: boolean;
}

export const BootSequence: React.FC<BootSequenceProps> = ({
  theme,
  cwd,
  replaySignal,
  enabled,
}) => {
  const [phase, setPhase] = useState<BootPhase>(() => {
    if (typeof window === 'undefined' || !enabled || prefersReducedMotion()) return 'done';
    try {
      return window.sessionStorage.getItem(BOOT_FLAG) ? 'done' : 'power';
    } catch {
      return 'power';
    }
  });
  const [shown, setShown] = useState(0);
  const timers = useRef<number[]>([]);

  const shortCwd = cwd.replace(/^\/Users\/[^/]+/, '~') || '~';
  const isArasaka = theme === 'arasaka';
  const lines: Array<[string, string]> = isArasaka
    ? [
        ['ice', 'blackwall perimeter · active'],
        ['optic', 'kiroshi mk.4 · hud calibrated'],
        ['engram', 'mikoshi neural deck · 12 tactical holos'],
        ['stage', '12 arasaka protocols · 6-dot telemetry'],
        ['bridge', 'agy acp · loopback 127.0.0.1'],
        ['node', shortCwd],
      ]
    : [
        ['tube', 'phosphor warm-up · scanline pitch 3px'],
        ['raster', '53 sculptures · braille 36×17'],
        ['palette', THEME_LABEL[theme] || theme],
        ['tex', 'katex display plates'],
        ['bridge', 'agy acp · stdio json-rpc'],
        ['workspace', shortCwd],
      ];

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const finish = useCallback(() => {
    clearTimers();
    setPhase('done');
    try {
      window.sessionStorage.setItem(BOOT_FLAG, '1');
    } catch {
      /* private mode */
    }
  }, []);

  // Replay on demand (/boot)
  useEffect(() => {
    if (replaySignal > 0 && !prefersReducedMotion()) {
      clearTimers();
      setShown(0);
      setPhase('power');
    }
  }, [replaySignal]);

  // Timeline driver
  useEffect(() => {
    if (phase === 'power') {
      later(() => setPhase('post'), 340);
    } else if (phase === 'post') {
      lines.forEach((_, i) => later(() => setShown(i + 1), 120 * (i + 1)));
      later(finish, 120 * lines.length + 260);
    }
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Any key or click skips
  useEffect(() => {
    if (phase !== 'power' && phase !== 'post') return;
    const skip = () => finish();
    window.addEventListener('keydown', skip, { once: true });
    window.addEventListener('pointerdown', skip, { once: true });
    return () => {
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
    };
  }, [phase, finish]);

  if (phase === 'done') return null;

  const filled = Math.round((shown / lines.length) * BAR_CELLS);
  const clock = new Date().toTimeString().slice(0, 8);

  return (
    <div className="fx-boot" data-phase={phase} role="presentation">
      <div className="fx-boot-screen">
        <div className="fx-boot-head">
          <span>{isArasaka ? 'ARASAKA CORP // DECK BIOS v4.77' : 'AGY · tty0'}</span>
          <span>{isArasaka ? `ARASAKA · ${clock}` : clock}</span>
        </div>
        {lines.slice(0, shown).map(([k, v]) => (
          <div key={k} className="fx-boot-line">
            <span className="fx-boot-key">{isArasaka ? '//' : '›'} {k}</span>
            <span className="fx-boot-val">{v}</span>
            <span className="fx-boot-ok">{isArasaka ? 'SYNC' : 'ok'}</span>
          </div>
        ))}
        <div className="fx-boot-bar">
          [{'█'.repeat(filled)}
          <span style={{ color: 'var(--fg-dim)' }}>{'░'.repeat(BAR_CELLS - filled)}</span>]
        </div>
        <div className="fx-boot-hint">any key to skip</div>
      </div>
    </div>
  );
};
