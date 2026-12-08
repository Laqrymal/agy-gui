import type { SessionSummary } from '../types/acp';

// Paths have already been resolved by the workspace picker or ACP. Keep case
// and directory identity intact, including the filesystem root.
export function normalizeWorkspacePath(path: string): string {
  return path.replace(/\/+$/, '') || (path.startsWith('/') ? '/' : '');
}

export function isStandaloneWorkspacePath(
  cwd: string,
  standaloneRoot?: string | null
): boolean {
  if (!cwd || !standaloneRoot) return false;
  const root = normalizeWorkspacePath(standaloneRoot);
  const target = normalizeWorkspacePath(cwd);
  if (!root || !target || target === root) return false;
  return target.startsWith(`${root}/`);
}

export function preferredWorkspaceChats(sessions: SessionSummary[], remembered: Record<string, string>) {
  const byFolder = new Map<string, SessionSummary>();
  for (const session of sessions) {
    const cwd = normalizeWorkspacePath(session.cwd);
    if (!cwd || !session.sessionId) continue;
    const current = byFolder.get(cwd);
    // The last chat opened in the GUI wins even if a different chat was edited later.
    if (!current || remembered[cwd] === session.sessionId ||
        (remembered[cwd] !== current.sessionId && (Date.parse(session.updatedAt) || 0) > (Date.parse(current.updatedAt) || 0))) {
      byFolder.set(cwd, session);
    }
  }
  return byFolder;
}

export type DropPosition = 'before' | 'after';

export function reorderById(
  ids: readonly string[],
  draggedId: string,
  targetId: string,
  position: DropPosition
): string[] {
  if (!draggedId || !targetId || draggedId === targetId) return [...ids];
  const fromIdx = ids.indexOf(draggedId);
  const toIdx = ids.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1) return [...ids];
  const next = ids.filter((id) => id !== draggedId);
  const insertAnchor = next.indexOf(targetId);
  if (insertAnchor === -1) return [...ids];
  const insertAt = position === 'after' ? insertAnchor + 1 : insertAnchor;
  next.splice(insertAt, 0, draggedId);
  return next;
}

export function applySessionOrder<T extends { sessionId: string }>(
  sessions: readonly T[],
  order: readonly string[]
): T[] {
  if (!order.length || sessions.length <= 1) return [...sessions];
  const rank = new Map<string, number>();
  order.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  const unranked: T[] = [];
  const ranked: T[] = [];
  for (const session of sessions) {
    if (rank.has(session.sessionId)) ranked.push(session);
    else unranked.push(session);
  }
  ranked.sort((a, b) => (rank.get(a.sessionId) ?? 0) - (rank.get(b.sessionId) ?? 0));
  return [...unranked, ...ranked];
}

export function mergeSessionOrder(
  existingOrder: readonly string[],
  bucketOrderedIds: readonly string[],
  draggedId: string,
  targetId: string,
  position: DropPosition
): string[] {
  const reordered = reorderById(bucketOrderedIds, draggedId, targetId, position);
  if (reordered.length === bucketOrderedIds.length && reordered.every((id, idx) => id === bucketOrderedIds[idx])) {
    return [...existingOrder];
  }
  const bucketSet = new Set(reordered);
  const preserved = existingOrder.filter((id) => !bucketSet.has(id));
  return [...preserved, ...reordered].slice(-500);
}
