import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePresence, useRetainedValue, type PresencePhase } from '../hooks/usePresence';
import { useI18n } from '../i18n';

export type Picture = { url: string; name: string; thumbnail?: HTMLImageElement };
type Point = { x: number; y: number };
const fit = { scale: 1, x: 0, y: 0 };
const maximumScale = 8;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function Viewer({ image, phase, onClose }: { image: Picture; phase: PresencePhase; onClose: () => void }) {
  const [view, setView] = useState(fit);
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setView(fit);
    pointers.current.clear();
  }, [image]);

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab' && frameRef.current) {
        const focusables = Array.from(
          frameRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (event.shiftKey) {
            if (active === first || !frameRef.current.contains(active)) {
              event.preventDefault();
              last.focus();
            }
          } else if (active === last || !frameRef.current.contains(active)) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const move = useCallback((factor: number, from?: Point, to = from) => {
    const stage = stageRef.current, img = imageRef.current;
    if (!stage || !img) return;
    const rect = stage.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;
    const width = img.offsetWidth, height = img.offsetHeight;
    setView(old => {
      const scale = clamp(old.scale * factor, 1, maximumScale);
      const ratio = scale / old.scale;
      // Preserve the image point under the gesture while its center moves.
      const left = (to?.x ?? centerX) - centerX - ((from?.x ?? centerX) - centerX - old.x) * ratio;
      const top = (to?.y ?? centerY) - centerY - ((from?.y ?? centerY) - centerY - old.y) * ratio;
      // Clamp against the fitted picture, not its letterbox margins. Otherwise
      // the point under the fingers drifts until the image fills the viewport.
      const maxX = width * (scale - 1) / 2;
      const maxY = height * (scale - 1) / 2;
      const x = clamp(left, -maxX, maxX), y = clamp(top, -maxY, maxY);
      return scale === old.scale && x === old.x && y === old.y ? old : { scale, x, y };
    });
  }, []);

  useEffect(() => {
    const stage = stageRef.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
      const point = { x: event.clientX, y: event.clientY };
      if (event.ctrlKey) move(Math.exp(-event.deltaY * unit / 100), point);
      else move(1, point, { x: point.x - event.deltaX * unit, y: point.y - event.deltaY * unit });
    };
    // Chromium delivers Mac trackpad magnification as cancellable Ctrl+wheel events.
    stage.addEventListener('wheel', wheel, { passive: false });
    const resize = new ResizeObserver(() => move(1));
    resize.observe(stage);
    resize.observe(imageRef.current!);
    return () => { stage.removeEventListener('wheel', wheel); resize.disconnect(); };
  }, [move]);

  function pointerMove(event: React.PointerEvent) {
    const active = pointers.current;
    const before = active.get(event.pointerId);
    if (!before) return;
    const after = { x: event.clientX, y: event.clientY };
    active.set(event.pointerId, after);
    const other = [...active].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) move(1, before, after);
    else if (distance(before, other) > 0) {
      move(distance(after, other) / distance(before, other), midpoint(before, other), midpoint(after, other));
    }
  }

  const { tr } = useI18n();
  return (
    <div className="lightbox-backdrop" data-presence={phase} role="dialog" aria-modal="true" aria-label={image.name}
      aria-keyshortcuts={image.thumbnail ? 'ArrowLeft ArrowRight Escape' : 'Escape'} onClick={onClose}>
      <div ref={frameRef} className="lightbox-frame tty-popup" data-presence={phase} onClick={event => event.stopPropagation()}>
        <div className="lightbox-toolbar">
          <span className="lightbox-title" title={image.thumbnail ? tr('← Previous image · → Next image', '← 上一张 · → 下一张') : undefined}>IMG :: {image.name}</span>
          <button type="button" aria-label="Zoom out" disabled={view.scale === 1} onClick={() => move(1 / 1.5)}>−</button>
          <button type="button" aria-label="Fit image" title={tr('Reset to fit', '重置以适应窗口')} onClick={() => setView(fit)}>{tr('Fit', '适应')} · {Math.round(view.scale * 100)}%</button>
          <button type="button" aria-label="Zoom in" disabled={view.scale === maximumScale} onClick={() => move(1.5)}>+</button>
          <button type="button" className="tui-copy-btn" autoFocus aria-label="Close image" onClick={onClose}>[ESC]</button>
        </div>
        <div ref={stageRef} className="lightbox-stage" data-zoomed={view.scale > 1}
          onPointerDown={event => {
            if (event.button !== 0 || pointers.current.size >= 2) return;
            pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Synthetic or unsupported pointer capture
            }
          }}
          onPointerMove={pointerMove}
          onPointerUp={event => pointers.current.delete(event.pointerId)}
          onPointerCancel={event => pointers.current.delete(event.pointerId)}
          onLostPointerCapture={event => pointers.current.delete(event.pointerId)}
        >
          <img ref={imageRef} className="lightbox-img" src={image.url} alt={image.name}
            draggable={false} referrerPolicy="no-referrer"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
        </div>
      </div>
    </div>
  );
}

export function ImageLightbox({ image, onClose }: { image: Picture | null; onClose: () => void }) {
  const { mounted, phase } = usePresence(Boolean(image), 135, 175);
  const shown = useRetainedValue(image, mounted);
  return mounted && shown ? <Viewer image={shown} phase={phase} onClose={onClose} /> : null;
}
