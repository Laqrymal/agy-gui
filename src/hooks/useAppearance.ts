import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_APPEARANCE, parseAppearance } from '../data/appearance';
import type { AppearancePreferences } from '../types/acp';

function readLocalAppearance(): AppearancePreferences {
  try {
    const storage = window.localStorage;
    const previous = parseAppearance({
      textFont: storage.getItem('agy.textFont'), codeFont: storage.getItem('agy.codeFont'),
      fontSize: Number(storage.getItem('agy.fontSize')), conversationWidth: storage.getItem('agy.width'),
      fxLevel: storage.getItem('agy.fx'),
    });
    const stored = parseAppearance(JSON.parse(storage.getItem('agy.appearance') ?? '{}'));
    return { ...DEFAULT_APPEARANCE, ...previous, ...stored };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function useAppearance() {
  const [appearance, setAppearance] = useState(readLocalAppearance);
  const [appearanceError, setAppearanceError] = useState('');
  const confirmed = useRef(appearance);
  const pending = useRef<Partial<AppearancePreferences>>({});
  const editedBeforeHydration = useRef<Partial<AppearancePreferences>>({});
  const hydrated = useRef(false);
  const revision = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const saves = useRef(Promise.resolve());

  const hydrateAppearance = useCallback((raw: unknown) => {
    hydrated.current = true;
    confirmed.current = { ...confirmed.current, ...parseAppearance(raw) };
    setAppearance({ ...confirmed.current, ...editedBeforeHydration.current });
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem('agy.appearance', JSON.stringify(appearance)); }
    catch { /* The file-backed preferences still work if browser storage is unavailable. */ }
  }, [appearance]);

  const flush = useCallback(() => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const patch = { ...pending.current };
    const version = revision.current;
    saves.current = saves.current.then(async () => {
      try {
        const response = await fetch('/api/agy/settings', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appearance: patch }), keepalive: true,
        });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || 'Could not save appearance.');
        confirmed.current = { ...confirmed.current, ...patch };
        if (version === revision.current) pending.current = {};
      } catch (error) {
        if (version !== revision.current) return; // A newer save includes these edits.
        pending.current = {};
        editedBeforeHydration.current = {};
        setAppearance(confirmed.current);
        setAppearanceError(error instanceof Error ? error.message : 'Could not save appearance.');
      }
    });
  }, []);

  const updateAppearance = useCallback((patch: Partial<AppearancePreferences>) => {
    const valid = parseAppearance(patch);
    if (!Object.keys(valid).length) return;
    if (!hydrated.current) Object.assign(editedBeforeHydration.current, valid);
    Object.assign(pending.current, valid);
    revision.current++;
    setAppearance((current) => ({ ...current, ...valid }));
    setAppearanceError('');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 250);
  }, [flush]);

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  return { appearance, hydrateAppearance, updateAppearance, appearanceError };
}
