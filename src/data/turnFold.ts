import type { PlanEntry, ToolCallItem, TranscriptEntry } from '../types/acp';

export interface IndexedTranscriptEntry {
  entry: TranscriptEntry;
  originalIndex: number;
}

export interface TurnProcessSummary {
  toolCount: number;
  failedToolCount: number;
  toolNames: string[];
  thoughtCount: number;
  assistantStepCount: number;
  planCount: number;
  planDone?: number;
  planTotal?: number;
  permissionCount: number;
  imageCount: number;
  otherCount: number;
  durationMs?: number;
}

export type TranscriptDisplayNode =
  | {
      kind: 'entry';
      entry: TranscriptEntry;
      originalIndex: number;
    }
  | {
      kind: 'turn_process';
      id: string;
      userEntryId: string;
      entries: IndexedTranscriptEntry[];
      summary: TurnProcessSummary;
    };

export interface GroupTranscriptOptions {
  isStreaming: boolean;
  activePlan?: PlanEntry[];
}

function formatToolShortName(tool: ToolCallItem): string {
  const map: Record<string, string> = {
    run_command: 'Bash',
    read_file: 'Read',
    write_file: 'Write',
    edit_file: 'Edit',
    search_web: 'WebSearch',
    list_dir: 'List',
    grep_search: 'Grep',
    find_by_name: 'Glob',
    invoke_subagent: 'Subagent',
  };
  if (map[tool.name]) return map[tool.name];
  if (tool.kind === 'execute') return 'Bash';
  if (tool.kind === 'read') return 'Read';
  if (tool.kind === 'edit') return 'Edit';
  if (tool.kind === 'search') return 'Search';
  return tool.name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function isHiddenTranscriptEntry(
  entry: TranscriptEntry,
  isStreaming: boolean,
  activePlan?: PlanEntry[]
): boolean {
  if (entry.kind === 'tool' && entry.tool.planApplied && entry.tool.status === 'completed') {
    return true;
  }
  if (entry.kind === 'plan' && isStreaming && activePlan && entry.steps === activePlan) {
    return true;
  }
  return false;
}

export function summarizeTurnProcess(items: IndexedTranscriptEntry[]): TurnProcessSummary {
  let toolCount = 0;
  let failedToolCount = 0;
  const toolNames: string[] = [];
  const seenToolNames = new Set<string>();
  let thoughtCount = 0;
  let assistantStepCount = 0;
  let planCount = 0;
  let planDone: number | undefined;
  let planTotal: number | undefined;
  let permissionCount = 0;
  let imageCount = 0;
  let otherCount = 0;

  let minStart = Infinity;
  let maxEnd = -Infinity;

  const trackSpan = (startedAt?: number, completedAt?: number) => {
    if (typeof startedAt === 'number' && Number.isFinite(startedAt)) {
      if (startedAt < minStart) minStart = startedAt;
      if (startedAt > maxEnd) maxEnd = startedAt;
    }
    if (typeof completedAt === 'number' && Number.isFinite(completedAt)) {
      if (completedAt > maxEnd) maxEnd = completedAt;
    }
  };

  for (const { entry } of items) {
    if (entry.kind === 'tool') {
      toolCount++;
      if (entry.tool.status === 'failed' || entry.tool.status === 'cancelled') {
        failedToolCount++;
      }
      const shortName = formatToolShortName(entry.tool);
      if (!seenToolNames.has(shortName)) {
        seenToolNames.add(shortName);
        toolNames.push(shortName);
      }
      trackSpan(entry.tool.startedAt, entry.tool.completedAt);
    } else if (entry.kind === 'thought') {
      thoughtCount++;
      trackSpan(entry.startedAt, entry.completedAt);
    } else if (entry.kind === 'assistant') {
      assistantStepCount++;
      trackSpan(entry.startedAt, entry.completedAt);
    } else if (entry.kind === 'plan') {
      planCount++;
      planTotal = entry.steps.length;
      planDone = entry.steps.filter((s) => s.status === 'completed').length;
    } else if (entry.kind === 'permission') {
      permissionCount++;
    } else if (entry.kind === 'image') {
      imageCount++;
    } else {
      otherCount++;
    }
  }

  const durationMs =
    Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd >= minStart
      ? maxEnd - minStart
      : undefined;

  return {
    toolCount,
    failedToolCount,
    toolNames,
    thoughtCount,
    assistantStepCount,
    planCount,
    planDone,
    planTotal,
    permissionCount,
    imageCount,
    otherCount,
    durationMs,
  };
}

/**
 * Groups intermediate turn activity (tool calls, thoughts, intermediate assistant
 * notes, plans, resolved permissions) strictly between a user prompt and the
 * turn's final response once that turn has finished generating.
 *
 * Keeps:
 * - Active streaming turns unfolded until generation finishes.
 * - Contiguous assistant + image response tails visible as the final response.
 * - Trailing `turn_diff` cards and system notices visible below the response.
 * - Lone single-thought / single-plan turns unwrapped (they already self-fold to 1 line).
 * - Any turn with an unresolved permission box unfolded.
 */
export function groupTranscriptEntries(
  entries: TranscriptEntry[],
  options: GroupTranscriptOptions
): TranscriptDisplayNode[] {
  const { isStreaming, activePlan } = options;
  const nodes: TranscriptDisplayNode[] = [];

  const pushRawRange = (start: number, end: number) => {
    for (let i = start; i < end; i++) {
      nodes.push({ kind: 'entry', entry: entries[i], originalIndex: i });
    }
  };

  let cursor = 0;

  // Emit any leading entries before the first user prompt untouched.
  while (cursor < entries.length && entries[cursor].kind !== 'user') {
    nodes.push({ kind: 'entry', entry: entries[cursor], originalIndex: cursor });
    cursor++;
  }

  while (cursor < entries.length) {
    const userIdx = cursor;
    const userEntry = entries[userIdx];
    let turnEnd = userIdx + 1;
    while (turnEnd < entries.length && entries[turnEnd].kind !== 'user') {
      turnEnd++;
    }

    // Always render the user prompt itself.
    nodes.push({ kind: 'entry', entry: userEntry, originalIndex: userIdx });

    const isLastTurn = turnEnd === entries.length;
    const turnFinished = !isLastTurn || !isStreaming;

    if (!turnFinished) {
      pushRawRange(userIdx + 1, turnEnd);
      cursor = turnEnd;
      continue;
    }

    // Find the final assistant response in this turn.
    let lastAssistantIdx = -1;
    for (let i = turnEnd - 1; i > userIdx; i--) {
      if (entries[i].kind === 'assistant') {
        lastAssistantIdx = i;
        break;
      }
    }

    if (lastAssistantIdx === -1) {
      pushRawRange(userIdx + 1, turnEnd);
      cursor = turnEnd;
      continue;
    }

    // Include any immediately preceding assistant/image entries that form part of the same final response.
    let responseStartIdx = lastAssistantIdx;
    while (
      responseStartIdx - 1 > userIdx &&
      (entries[responseStartIdx - 1].kind === 'assistant' ||
        entries[responseStartIdx - 1].kind === 'image')
    ) {
      responseStartIdx--;
    }

    const intermediate: IndexedTranscriptEntry[] = [];
    let hasUnresolvedPermission = false;
    let hasCompactEntry = false;
    for (let i = userIdx + 1; i < responseStartIdx; i++) {
      const entry = entries[i];
      if (isHiddenTranscriptEntry(entry, isStreaming, activePlan)) continue;
      if (entry.kind === 'compact') {
        hasCompactEntry = true;
      }
      if (entry.kind === 'permission' && !entry.permission.resolved) {
        hasUnresolvedPermission = true;
      }
      intermediate.push({ entry, originalIndex: i });
    }

    const shouldFold =
      !hasUnresolvedPermission &&
      !hasCompactEntry &&
      (intermediate.length >= 2 ||
        (intermediate.length === 1 &&
          (intermediate[0].entry.kind === 'tool' ||
            intermediate[0].entry.kind === 'permission' ||
            intermediate[0].entry.kind === 'assistant')));

    if (shouldFold) {
      nodes.push({
        kind: 'turn_process',
        id: `turn-process:${userEntry.id}`,
        userEntryId: userEntry.id,
        entries: intermediate,
        summary: summarizeTurnProcess(intermediate),
      });
      pushRawRange(responseStartIdx, turnEnd);
    } else {
      pushRawRange(userIdx + 1, turnEnd);
    }

    cursor = turnEnd;
  }

  return nodes;
}
