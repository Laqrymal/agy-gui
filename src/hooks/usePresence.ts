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
  const prevOpen = useRef(open);
  const initialized = useRef(false);

  useLayoutEffect(() => {
    const instant = isInstantMotion();
    if (!initialized.current) {
      initialized.current = true;
      prevOpen.current = open;
      if (open) {
        if (instant) {
          setPhase('open');
          return;
        }
        setPhase('entering');
        const timer = window.setTimeout(() => setPhase('open'), enterMs);
        return () => window.clearTimeout(timer);
      }
      return;
    }

    if (open === prevOpen.current) return;
    prevOpen.current = open;

    if (instant) {
      setPhase(open ? 'open' : 'closed');
      return;
    }

    if (open) {
      setPhase('entering');
      const timer = window.setTimeout(() => setPhase('open'), enterMs);
      return () => window.clearTimeout(timer);
    }

    setPhase('exiting');
    const timer = window.setTimeout(() => setPhase('closed'), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, enterMs, exitMs]);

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
