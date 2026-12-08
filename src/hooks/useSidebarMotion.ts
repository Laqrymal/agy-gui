import { useEffect, useRef, useState } from 'react';

export type SidebarMotionPhase = 'open' | 'opening' | 'closing' | 'closed';

export interface SidebarMotionState {
  phase: SidebarMotionPhase;
  motionEpoch: number;
  sealEpoch: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Coordinates crisp fold/unfold motion phases for left/right terminal rails.
 * - Never animates on initial mount.
 * - Snaps synchronously when reduced-motion or fxLevel='off' is active.
 * - Cleanly reverses if toggled rapidly mid-animation.
 */
export function useSidebarMotion(
  isOpen: boolean,
  disabled: boolean,
  openDurationMs = 310,
  closeDurationMs = 250
): SidebarMotionState {
  const reduced = disabled || prefersReducedMotion();
  const [phase, setPhase] = useState<SidebarMotionPhase>(() => (isOpen ? 'open' : 'closed'));
  const [motionEpoch, setMotionEpoch] = useState(0);
  const [sealEpoch, setSealEpoch] = useState(0);
  const prevOpenRef = useRef(isOpen);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const prevOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (reduced) {
      setPhase(isOpen ? 'open' : 'closed');
      return;
    }

    if (prevOpen === isOpen) {
      return;
    }

    setMotionEpoch((n) => n + 1);

    if (isOpen) {
      setPhase('opening');
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setPhase('open');
      }, openDurationMs);
    } else {
      setPhase('closing');
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setPhase('closed');
        setSealEpoch((n) => n + 1);
      }, closeDurationMs);
    }

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isOpen, reduced, openDurationMs, closeDurationMs]);

  if (reduced) {
    return {
      phase: isOpen ? 'open' : 'closed',
      motionEpoch: 0,
      sealEpoch: 0,
    };
  }

  return { phase, motionEpoch, sealEpoch };
}
