import type { GitDiffFile, TranscriptEntry, TurnGitDiff } from '../types/acp.js';

const CONTEXT_LINES = 3;
const MAX_LCS_CELLS = 250_000;

interface DiffOp {
  type: 'eq' | 'add' | 'del';
  line: string;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function computeLineOps(oldLines: string[], newLines: string[]): DiffOp[] {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const a = oldLines.slice(prefix, oldLines.length - suffix);
  const b = newLines.slice(prefix, newLines.length - suffix);

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ type: 'eq', line: oldLines[i] });

  if (a.length === 0) {
    for (const line of b) ops.push({ type: 'add', line });
  } else if (b.length === 0) {
    for (const line of a) ops.push({ type: 'del', line });
  } else if (a.length * b.length > MAX_LCS_CELLS) {
    // Bounded fallback for very large files so rendering never stalls the UI thread.
    for (const line of a) ops.push({ type: 'del', line });
    for (const line of b) ops.push({ type: 'add', line });
  } else {
    const n = a.length;
    const m = b.length;
    const cols = m + 1;
    const dp = new Uint32Array((n + 1) * cols);

    for (let i = n - 1; i >= 0; i--) {
      const row = i * cols;
      const nextRow = (i + 1) * cols;
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        ops.push({ type: 'eq', line: a[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        ops.push({ type: 'del', line: a[i] });
        i++;
      } else {
        ops.push({ type: 'add', line: b[j] });
        j++;
      }
    }
    while (i < n) ops.push({ type: 'del', line: a[i++] });
    while (j < m) ops.push({ type: 'add', line: b[j++] });
  }

  for (let i = oldLines.length - suffix; i < oldLines.length; i++) {
    ops.push({ type: 'eq', line: oldLines[i] });
  }

  return ops;
}

export function buildUnifiedLineDiff(
  displayPath: string,
  oldText = '',
  newText = ''
): GitDiffFile | null {
  if (oldText === newText) return null;

  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const status = oldLines.length === 0 ? 'A' : newLines.length === 0 ? 'D' : 'M';
  const ops = computeLineOps(oldLines, newLines);

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === 'add') additions++;
    else if (op.type === 'del') deletions++;
  }
  if (additions === 0 && deletions === 0) return null;

  // Group non-equal ops into unified hunks with CONTEXT_LINES padding.
  const changedIndices: number[] = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'eq') changedIndices.push(i);
  }

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - CONTEXT_LINES);
    const end = Math.min(ops.length - 1, idx + CONTEXT_LINES);
    const last = hunks[hunks.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  // Precompute 1-based line coordinates before each op.
  const oldPos = new Int32Array(ops.length + 1);
  const newPos = new Int32Array(ops.length + 1);
  let ol = 1;
  let nl = 1;
  for (let i = 0; i < ops.length; i++) {
    oldPos[i] = ol;
    newPos[i] = nl;
    if (ops[i].type !== 'add') ol++;
    if (ops[i].type !== 'del') nl++;
  }
  oldPos[ops.length] = ol;
  newPos[ops.length] = nl;

  const out: string[] = [
    status === 'A' ? '--- /dev/null' : `--- a/${displayPath}`,
    status === 'D' ? '+++ /dev/null' : `+++ b/${displayPath}`,
  ];

  for (const h of hunks) {
    let oldCount = 0;
    let newCount = 0;
    const body: string[] = [];
    for (let i = h.start; i <= h.end; i++) {
      const op = ops[i];
      if (op.type === 'eq') {
        oldCount++;
        newCount++;
        body.push(` ${op.line}`);
      } else if (op.type === 'del') {
        oldCount++;
        body.push(`-${op.line}`);
      } else {
        newCount++;
        body.push(`+${op.line}`);
      }
    }
    const oldStart = oldCount === 0 ? 0 : oldPos[h.start];
    const newStart = newCount === 0 ? 0 : newPos[h.start];
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const line of body) out.push(line);
  }

  return {
    path: displayPath,
    status,
    additions,
    deletions,
    diff: out.join('\n'),
  };
}

function normalizeDisplayPath(rawPath: string, cwd: string): string {
  const cleanFile = rawPath.replace(/\\/g, '/').trim();
  const cleanCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (cleanCwd && cleanFile.startsWith(`${cleanCwd}/`)) {
    return cleanFile.slice(cleanCwd.length + 1);
  }
  return cleanFile;
}

/**
 * Fallback per-prompt diff builder for non-Git workspaces (or when Git snapshots
 * are disabled): aggregates tool-call diffs produced since the latest user prompt.
 */
export function buildToolTurnDiff(entries: TranscriptEntry[], cwd: string): TurnGitDiff | null {
  let startIdx = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].kind === 'user') {
      startIdx = i + 1;
      break;
    }
  }

  const byFile = new Map<string, { oldText: string; newText: string }>();

  for (let i = startIdx; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.kind === 'turn_diff') return null;
    if (entry.kind !== 'tool' || entry.tool.status !== 'completed') continue;

    for (const part of entry.tool.outputParts) {
      if (part.type !== 'diff' || !part.path) continue;
      const displayPath = normalizeDisplayPath(part.path, cwd);
      const prev = byFile.get(displayPath);
      const nextNew = part.newText ?? '';
      if (!prev) {
        byFile.set(displayPath, { oldText: part.oldText ?? '', newText: nextNew });
      } else {
        prev.newText = nextNew;
      }
    }
  }

  if (byFile.size === 0) return null;

  const files: GitDiffFile[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const [displayPath, state] of byFile) {
    const fileDiff = buildUnifiedLineDiff(displayPath, state.oldText, state.newText);
    if (!fileDiff) continue;
    totalAdditions += fileDiff.additions;
    totalDeletions += fileDiff.deletions;
    files.push(fileDiff);
  }

  if (files.length === 0) return null;

  return {
    source: 'tool',
    capturedAt: Date.now(),
    files,
    totalAdditions,
    totalDeletions,
  };
}
