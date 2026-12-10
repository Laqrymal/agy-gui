import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ResizeHandleProps {
  axis: 'x' | 'y';
  /** Identifies the boundary for styling & testing (e.g. 'sidebar', 'inspector', 'workspaces', 'standalone', 'composer'). */
  edge: string;
  label: string;
  /** Called on drag start (or keyboard step) to read the panel's current live pixel dimension. */
  getStartSize: () => number;
  /** Called continuously during drag with the signed delta along `axis` from drag start. */
  onResize: (startSize: number, delta: number) => void;
  /** Called on double-click or Home/0 key to reset to default automatic sizing. */
  onReset: () => void;
  /** Optional sign multiplier for keyboard arrow keys (+1 or -1). */
  keyboardSign?: 1 | -1;
  onActiveChange?: (axis: 'x' | 'y' | null) => void;
  /** Render inside a 0-size flex anchor (true for flex siblings, false when positioned inside an edge container). */
  anchored?: boolean;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  axis,
  edge,
  label,
  getStartSize,
  onResize,
  onReset,
  keyboardSign = 1,
  onActiveChange,
  anchored = true,
}) => {
  const [active, setActive] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const startPos = axis === 'x' ? e.clientX : e.clientY;
      const startSize = getStartSize();
      setActive(true);
      onActiveChange?.(axis);

      const target = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // synthetic events in tests may not have an active pointer capture target
      }

      const onMove = (ev: PointerEvent) => {
        const curr = axis === 'x' ? ev.clientX : ev.clientY;
        onResize(startSize, curr - startPos);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        try {
          if (target.hasPointerCapture(pointerId)) {
            target.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
        cleanupRef.current = null;
        setActive(false);
        onActiveChange?.(null);
      };

      cleanupRef.current = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [axis, getStartSize, onActiveChange, onResize]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 32 : 16;
      if (e.key === 'Home' || e.key === '0') {
        e.preventDefault();
        onReset();
        return;
      }
      if (axis === 'x') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onResize(getStartSize(), step * keyboardSign);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onResize(getStartSize(), -step * keyboardSign);
        }
      } else {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          onResize(getStartSize(), step * keyboardSign);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onResize(getStartSize(), -step * keyboardSign);
        }
      }
    },
    [axis, getStartSize, keyboardSign, onReset, onResize]
  );

  const handleEl = (
    <div
      className="pane-resize-handle"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      data-axis={axis}
      data-edge={edge}
      data-active={active || undefined}
      title={`${label} — drag to resize · double-click to reset`}
      onPointerDown={handlePointerDown}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onReset();
      }}
      onKeyDown={handleKeyDown}
    />
  );

  if (!anchored) return handleEl;
  return (
    <div className="pane-resize-anchor" data-axis={axis} data-edge={edge}>
      {handleEl}
    </div>
  );
};
