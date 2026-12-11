import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfigOptionChoice } from '../types/acp';
import { DecodeText } from './TerminalWidgets';

interface EffortSliderProps {
  options: ConfigOptionChoice[];
  value: string;
  onChange: (nextValue: string) => void;
  variant?: 'compact' | 'full';
}

export function effortIntensity(option: ConfigOptionChoice | undefined, activeIdx: number, maxIdx: number): 0 | 1 | 2 | 3 {
  const token = `${option?.value ?? ''} ${option?.name ?? ''}`.toLowerCase();
  if (/\b(xhigh|x-high|extra[\s_-]*high|extra|max|highest)\b/.test(token)) return 3;
  if (/\bhigh\b/.test(token)) return 2;
  if (/\b(medium|med|mid|normal|balanced|moderate)\b/.test(token)) return 1;
  if (/\b(low|minimal|min|none|off|fast)\b/.test(token)) return 0;
  return (maxIdx === 0 ? 2 : Math.min(3, Math.round((activeIdx / maxIdx) * 3))) as 0 | 1 | 2 | 3;
}

export const EffortSlider: React.FC<EffortSliderProps> = ({
  options,
  value,
  onChange,
  variant = 'compact',
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [snapPulse, setSnapPulse] = useState(0);

  const safeOptions = options.length > 0 ? options : [{ value: 'high', name: 'High' }];
  const maxIdx = Math.max(0, safeOptions.length - 1);
  const activeIdx = Math.max(
    0,
    safeOptions.findIndex((o) => o.value === value)
  );
  const activeOpt = safeOptions[activeIdx] || safeOptions[0];
  const pct = maxIdx > 0 ? (activeIdx / maxIdx) * 100 : 100;

  // Map effort level cleanly to 4 discrete color tiers: 0=cyan, 1=blue, 2=orange, 3=red
  const intensity = effortIntensity(activeOpt, activeIdx, maxIdx);

  const commitIndex = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(maxIdx, idx));
      const choice = safeOptions[clamped];
      if (!choice || choice.value === value) return;
      setSnapPulse((n) => n + 1);
      onChange(choice.value);
    },
    [maxIdx, onChange, safeOptions, value]
  );

  const indexFromClientX = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el || maxIdx === 0) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return Math.round(ratio * maxIdx);
    },
    [maxIdx]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // synthetic events or unsupported pointer capture
    }
    setDragging(true);
    commitIndex(indexFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    commitIndex(indexFromClientX(e.clientX));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setDragging(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      commitIndex(activeIdx + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      commitIndex(activeIdx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitIndex(maxIdx);
    }
  };

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 4 && Math.abs(e.deltaX) < 4) return;
      e.preventDefault();
      const dir = (e.deltaY !== 0 ? -e.deltaY : e.deltaX) > 0 ? 1 : -1;
      commitIndex(activeIdx + dir);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeIdx, commitIndex]);

  return (
    <div
      ref={rootRef}
      className="effort-slider"
      data-variant={variant}
      data-intensity={intensity}
      data-dragging={dragging}
      title={`Thinking effort: ${activeOpt.name} (drag, click, scroll, or ←/→)`}
    >
      <div className="effort-slider-main">
        <span className="effort-bracket" aria-hidden="true">
          [
        </span>

        <div
          ref={trackRef}
          className="effort-track"
          role="slider"
          tabIndex={0}
          aria-label="Thinking effort"
          aria-valuemin={0}
          aria-valuemax={maxIdx}
          aria-valuenow={activeIdx}
          aria-valuetext={activeOpt.name}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onLostPointerCapture={() => setDragging(false)}
          onKeyDown={handleKeyDown}
        >
          <span className="effort-rail-bg" aria-hidden="true" />
          <span className="effort-rail-fill" style={{ width: `${pct}%` }} aria-hidden="true" />

          {safeOptions.map((opt, idx) => {
            const tickPct = maxIdx > 0 ? (idx / maxIdx) * 100 : 100;
            return (
              <span
                key={opt.value}
                className="effort-tick"
                data-lit={idx <= activeIdx}
                data-active={idx === activeIdx}
                style={{ left: `${tickPct}%` }}
                aria-hidden="true"
              />
            );
          })}

          <span className="effort-thumb" style={{ left: `${pct}%` }} aria-hidden="true">
            {snapPulse > 0 && <span key={snapPulse} className="cytus-ring" />}
          </span>
        </div>

        <span className="effort-bracket" aria-hidden="true">
          ]
        </span>

        <span className="effort-label tabular">
          <DecodeText text={activeOpt.name.toLowerCase()} trigger={snapPulse} />
        </span>
      </div>

      {variant === 'full' && (
        <div className="effort-full-labels">
          {safeOptions.map((opt, idx) => (
            <button
              key={opt.value}
              type="button"
              className="effort-tick-label"
              data-active={idx === activeIdx}
              onClick={() => commitIndex(idx)}
            >
              {opt.name.toLowerCase()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
