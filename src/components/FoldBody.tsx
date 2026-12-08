import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type FoldPhase = 'closed' | 'opening' | 'open' | 'closing';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// Keep outgoing content mounted through the crisp close animation, while
// avoiding DOM construction for closed blocks when history first opens.
export function FoldBody({ open, children }: { open: boolean; children: ReactNode }) {
  const [phase, setPhase] = useState<FoldPhase>(open ? 'open' : 'closed');
  const prevOpen = useRef(open);

  useLayoutEffect(() => {
    if (open === prevOpen.current) return;
    prevOpen.current = open;

    if (prefersReducedMotion()) {
      setPhase(open ? 'open' : 'closed');
      return;
    }

    if (open) {
      setPhase('opening');
      const timer = window.setTimeout(() => setPhase('open'), 240);
      return () => window.clearTimeout(timer);
    }

    setPhase('closing');
    const timer = window.setTimeout(() => setPhase('closed'), 190);
    return () => window.clearTimeout(timer);
  }, [open]);

  const mounted = open || phase !== 'closed';

  return (
    <div className="tty-fold" data-open={open} data-phase={phase}>
      <div className="tty-fold-inner">{mounted && children}</div>
    </div>
  );
}
