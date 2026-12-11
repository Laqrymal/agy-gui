import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isInstantMotion } from '../hooks/usePresence';

type FoldPhase = 'closed' | 'opening' | 'open' | 'closing';

interface FoldBodyProps {
  open: boolean;
  children: ReactNode;
  className?: string;
  openMs?: number;
  closeMs?: number;
}

// Keep outgoing content mounted through the crisp close animation, while
// avoiding DOM construction for closed blocks when history first opens.
export function FoldBody({
  open,
  children,
  className,
  openMs = 240,
  closeMs = 190,
}: FoldBodyProps) {
  const [phase, setPhase] = useState<FoldPhase>(open ? 'open' : 'closed');
  const prevOpen = useRef(open);

  useLayoutEffect(() => {
    if (open === prevOpen.current) return;
    prevOpen.current = open;

    if (isInstantMotion()) {
      setPhase(open ? 'open' : 'closed');
      return;
    }

    if (open) {
      setPhase('opening');
      const timer = window.setTimeout(() => setPhase('open'), openMs);
      return () => window.clearTimeout(timer);
    }

    setPhase('closing');
    const timer = window.setTimeout(() => setPhase('closed'), closeMs);
    return () => window.clearTimeout(timer);
  }, [open, openMs, closeMs]);

  const mounted = open || phase !== 'closed';
  const classes = className ? `tty-fold ${className}` : 'tty-fold';

  return (
    <div className={classes} data-open={open} data-phase={phase}>
      <div className="tty-fold-inner">{mounted && children}</div>
    </div>
  );
}
