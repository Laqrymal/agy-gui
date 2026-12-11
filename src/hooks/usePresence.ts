import { useLayoutEffect, useRef, useState } from 'react';

export type PresencePhase = 'entering' | 'open' | 'exiting' | 'closed';

export function isInstantMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true;
  }
  const shell = document.querySelector<HTMLElement>('.app-shell');
  return shell?.dataset.fx === 'off';
}

export type PresenceStep =
  | { type: 'idle' }
  | { type: 'set'; phase: PresencePhase }
  | { type: 'timer'; nextPhase: 'open' | 'closed'; delayMs: number };

export function nextPresenceStep(
  open: boolean,
  phase: PresencePhase,
  instant: boolean,
  enterMs: number,
  exitMs: number
): PresenceStep {
  if (open) {
    if (instant) {
      return phase !== 'open' ? { type: 'set', phase: 'open' } : { type: 'idle' };
    }
    if (phase === 'open') return { type: 'idle' };
    if (phase !== 'entering') return { type: 'set', phase: 'entering' };
    return { type: 'timer', nextPhase: 'open', delayMs: enterMs };
  }

  if (instant) {
    return phase !== 'closed' ? { type: 'set', phase: 'closed' } : { type: 'idle' };
  }
  if (phase === 'closed') return { type: 'idle' };
  if (phase !== 'exiting') return { type: 'set', phase: 'exiting' };
  return { type: 'timer', nextPhase: 'closed', delayMs: exitMs };
}

/**
 * Keeps an interactive popup, modal, or floating control mounted briefly while
 * its CLI shutter exit animation runs, and unmounts immediately under reduced
 * motion or FX: off.
 */
export function usePresence(
  open: boolean,
  exitMs = 135,
  enterMs = 175
): { mounted: boolean; phase: PresencePhase } {
  const [phase, setPhase] = useState<PresencePhase>(() =>
    open ? (isInstantMotion() ? 'open' : 'entering') : 'closed'
  );

  useLayoutEffect(() => {
    const step = nextPresenceStep(open, phase, isInstantMotion(), enterMs, exitMs);
    if (step.type === 'idle') return;
    if (step.type === 'set') {
      setPhase(step.phase);
      return;
    }
    const timer = window.setTimeout(() => setPhase(step.nextPhase), step.delayMs);
    return () => window.clearTimeout(timer);
  }, [open, phase, enterMs, exitMs]);

  const effectivePhase: PresencePhase = open
    ? phase === 'exiting' || phase === 'closed'
      ? 'entering'
      : phase
    : phase;

  return {
    mounted: open || phase !== 'closed',
    phase: effectivePhase,
  };
}

/**
 * Retains the last non-null payload while a presence-animated surface is
 * playing its exit animation so closing dialogs/tooltips never flash empty.
 */
export function useRetainedValue<T>(value: T | null, mounted: boolean): T | null {
  const lastRef = useRef<T | null>(value);
  if (value !== null) {
    lastRef.current = value;
  } else if (!mounted) {
    lastRef.current = null;
  }
  return value ?? (mounted ? lastRef.current : null);
}
