import type { GitPreferences } from '../types/acp.js';

export const DEFAULT_GIT_PREFERENCES: GitPreferences = {
  enabled: true,
  showPromptDiff: true,
  autoExpandPromptDiff: false,
  showStatusBarBranch: true,
  includeUntracked: true,
};

export function parseGitPreferences(raw: unknown): Partial<GitPreferences> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: Partial<GitPreferences> = {};
  if (typeof obj.enabled === 'boolean') out.enabled = obj.enabled;
  if (typeof obj.showPromptDiff === 'boolean') out.showPromptDiff = obj.showPromptDiff;
  if (typeof obj.autoExpandPromptDiff === 'boolean') out.autoExpandPromptDiff = obj.autoExpandPromptDiff;
  if (typeof obj.showStatusBarBranch === 'boolean') out.showStatusBarBranch = obj.showStatusBarBranch;
  if (typeof obj.includeUntracked === 'boolean') out.includeUntracked = obj.includeUntracked;
  return out;
}
