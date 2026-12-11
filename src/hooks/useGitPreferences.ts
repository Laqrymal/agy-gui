import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_GIT_PREFERENCES, parseGitPreferences } from '../data/git';
import type { GitPreferences, GitStatusResponse } from '../types/acp';

function readLocalGitPreferences(): GitPreferences {
  try {
    const raw = window.localStorage.getItem('agy.git');
    return { ...DEFAULT_GIT_PREFERENCES, ...parseGitPreferences(raw ? JSON.parse(raw) : {}) };
  } catch {
    return DEFAULT_GIT_PREFERENCES;
  }
}

export function useGitPreferences() {
  const [gitPrefs, setGitPrefs] = useState<GitPreferences>(readLocalGitPreferences);
  const confirmed = useRef(gitPrefs);
  const editedBeforeHydration = useRef<Partial<GitPreferences>>({});
  const hydrated = useRef(false);
  const saves = useRef(Promise.resolve());

  const hydrateGitPrefs = useCallback((raw: unknown) => {
    hydrated.current = true;
    confirmed.current = { ...confirmed.current, ...parseGitPreferences(raw) };
    setGitPrefs({ ...confirmed.current, ...editedBeforeHydration.current });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('agy.git', JSON.stringify(gitPrefs));
    } catch {
      /* ignore */
    }
  }, [gitPrefs]);

  const updateGitPrefs = useCallback((patch: Partial<GitPreferences>) => {
    const valid = parseGitPreferences(patch);
    if (!Object.keys(valid).length) return;
    if (!hydrated.current) Object.assign(editedBeforeHydration.current, valid);
    setGitPrefs((prev) => ({ ...prev, ...valid }));
    saves.current = saves.current.then(async () => {
      try {
        const res = await fetch('/api/agy/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ git: valid }),
          keepalive: true,
        });
        if (res.ok) {
          confirmed.current = { ...confirmed.current, ...valid };
        }
      } catch {
        /* keep local preference even if offline */
      }
    });
  }, []);

  return { gitPrefs, hydrateGitPrefs, updateGitPrefs };
}

export interface GitStatusBadge {
  isGitRepo: boolean;
  branch?: string;
  dirtyCount: number;
  stagedCount: number;
  ahead: number;
  behind: number;
}

const EMPTY_GIT_BADGE: GitStatusBadge = {
  isGitRepo: false,
  dirtyCount: 0,
  stagedCount: 0,
  ahead: 0,
  behind: 0,
};

export function useGitBadge(
  cwd: string,
  enabled: boolean,
  includeUntracked: boolean,
  refreshSignal: number
): GitStatusBadge {
  const [badge, setBadge] = useState<GitStatusBadge>(EMPTY_GIT_BADGE);
  const prevCwdRef = useRef(cwd);

  useEffect(() => {
    const cwdChanged = prevCwdRef.current !== cwd;
    prevCwdRef.current = cwd;
    if (!enabled || !cwd) {
      setBadge(EMPTY_GIT_BADGE);
      return;
    }
    if (cwdChanged) {
      setBadge(EMPTY_GIT_BADGE);
    }
    const controller = new AbortController();
    fetch(
      `/api/git/status?cwd=${encodeURIComponent(cwd)}&untracked=${includeUntracked ? '1' : '0'}`,
      { signal: controller.signal }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GitStatusResponse | null) => {
        if (controller.signal.aborted) return;
        if (!data) {
          setBadge(EMPTY_GIT_BADGE);
          return;
        }
        const uniquePaths = new Set([
          ...(data.staged || []).map((f) => f.path),
          ...(data.unstaged || []).map((f) => f.path),
        ]);
        setBadge({
          isGitRepo: Boolean(data.isGitRepo),
          branch: data.branch,
          dirtyCount: uniquePaths.size,
          stagedCount: data.staged?.length || 0,
          ahead: data.ahead || 0,
          behind: data.behind || 0,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBadge(EMPTY_GIT_BADGE);
        }
      });
    return () => controller.abort();
  }, [cwd, enabled, includeUntracked, refreshSignal]);

  return badge;
}
