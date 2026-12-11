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
  /** Optional ARIA value range metadata for assistive technologies. */
  valueMin?: number;
  valueMax?: number;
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
  valueMin = 0,
  valueMax = 1000,
}) => {
  const [active, setActive] = useState(false);
  const [ariaNow, setAriaNow] = useState<number>(0);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setAriaNow(Math.round(getStartSize() || 0));
  }, [getStartSize]);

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

      // Clean up any stale in-flight drag before starting a new one.
      cleanupRef.current?.();

      const startPos = axis === 'x' ? e.clientX : e.clientY;
      const startSize = getStartSize();
      setAriaNow(Math.round(startSize || 0));
      setActive(true);
      onActiveChange?.(axis);

      const target = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // synthetic events in tests may not have an active pointer capture target
      }

      let finished = false;
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const curr = axis === 'x' ? ev.clientX : ev.clientY;
        const delta = curr - startPos;
        onResize(startSize, delta);
        setAriaNow(Math.round(getStartSize() || startSize));
      };

      const finish = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        window.removeEventListener('blur', finish);
        target.removeEventListener('lostpointercapture', finish);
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

      const onPointerEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish();
      };

      cleanupRef.current = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      window.addEventListener('blur', finish);
      target.addEventListener('lostpointercapture', finish);
    },
    [axis, getStartSize, onActiveChange, onResize]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 32 : 16;
      if (e.key === 'Home' || e.key === '0') {
        e.preventDefault();
        onReset();
        window.requestAnimationFrame(() => setAriaNow(Math.round(getStartSize() || 0)));
        return;
      }
      if (axis === 'x') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onResize(getStartSize(), step * keyboardSign);
          window.requestAnimationFrame(() => setAriaNow(Math.round(getStartSize() || 0)));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onResize(getStartSize(), -step * keyboardSign);
          window.requestAnimationFrame(() => setAriaNow(Math.round(getStartSize() || 0)));
        }
      } else {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          onResize(getStartSize(), step * keyboardSign);
          window.requestAnimationFrame(() => setAriaNow(Math.round(getStartSize() || 0)));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onResize(getStartSize(), -step * keyboardSign);
          window.requestAnimationFrame(() => setAriaNow(Math.round(getStartSize() || 0)));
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
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      aria-valuenow={ariaNow}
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
