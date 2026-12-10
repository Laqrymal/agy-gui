import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'agy.panelLayout.v1';

export interface PanelLayout {
  sidebarWidth: number | null;
  inspectorWidth: number | null;
  workspacesHeight: number | null;
  standaloneHeight: number | null;
  composerHeight: number | null;
}

export const PANEL_LIMITS = {
  sidebar: { min: 180, max: 480, default: 238 },
  inspector: { min: 240, max: 720, default: 318 },
  workspaces: { min: 48, max: 440, default: 152 },
  standalone: { min: 72, max: 460 },
  composer: { min: 24, max: 440, snapAutoBelow: 34 },
  minMainWidth: 320,
} as const;

const DEFAULT_LAYOUT: PanelLayout = {
  sidebarWidth: null,
  inspectorWidth: null,
  workspacesHeight: null,
  standaloneHeight: null,
  composerHeight: null,
};

function sanitizeNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.max(min, Math.min(max, value)));
}

function readStoredLayout(): PanelLayout {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<Record<keyof PanelLayout, unknown>>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_LAYOUT;
    return {
      sidebarWidth: sanitizeNumber(parsed.sidebarWidth, PANEL_LIMITS.sidebar.min, PANEL_LIMITS.sidebar.max),
      inspectorWidth: sanitizeNumber(parsed.inspectorWidth, PANEL_LIMITS.inspector.min, PANEL_LIMITS.inspector.max),
      workspacesHeight: sanitizeNumber(parsed.workspacesHeight, PANEL_LIMITS.workspaces.min, PANEL_LIMITS.workspaces.max),
      standaloneHeight: sanitizeNumber(parsed.standaloneHeight, PANEL_LIMITS.standalone.min, PANEL_LIMITS.standalone.max),
      composerHeight: sanitizeNumber(parsed.composerHeight, PANEL_LIMITS.composer.min, PANEL_LIMITS.composer.max),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function clampValue(val: number, min: number, max: number): number {
  const safeMax = Math.max(min, max);
  return Math.round(Math.max(min, Math.min(safeMax, val)));
}

export function usePanelLayout() {
  const [layout, setLayout] = useState<PanelLayout>(() => readStoredLayout());
  const [resizingAxis, setResizingAxis] = useState<'x' | 'y' | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // ignore storage quota errors
    }
  }, [layout]);

  useEffect(() => {
    if (!resizingAxis) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = resizingAxis === 'x' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
    };
  }, [resizingAxis]);

  const setPanelValue = useCallback(<K extends keyof PanelLayout>(key: K, value: PanelLayout[K]) => {
    setLayout((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  const resetPanelValue = useCallback(<K extends keyof PanelLayout>(key: K) => {
    setLayout((prev) => (prev[key] === null ? prev : { ...prev, [key]: null }));
  }, []);

  return {
    layout,
    resizingAxis,
    setResizingAxis,
    setPanelValue,
    resetPanelValue,
  };
}
