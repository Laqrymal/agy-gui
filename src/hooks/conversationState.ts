import { DEFAULT_ACP_COMMANDS, DEFAULT_CONFIG_OPTIONS, classifySlashCommand } from '../data/commands';
import { pickThinkingVerb, type ThinkingVerb } from '../data/thinkingVerbs';
import { embeddedImage } from '../data/chatImages';
import type {
  AttachmentItem,
  ConfigOption,
  PlanEntry,
  SlashCommandItem,
  ToolCallItem,
  ToolOutputPart,
  TranscriptEntry,
  TurnUsage,
  UsageInfo,
} from '../types/acp';

export function uid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function parseToolContent(raw: unknown): ToolOutputPart[] {
  if (!Array.isArray(raw)) return [];
  const parts: ToolOutputPart[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === 'diff') {
      parts.push({
        type: 'diff',
        path: String(obj.path || 'file'),
        oldText: typeof obj.oldText === 'string' ? obj.oldText : undefined,
        newText: typeof obj.newText === 'string' ? obj.newText : undefined,
      });
    } else {
      const inner = (obj.type === 'content' ? obj.content : obj) as Record<string, unknown> | undefined;
      if (!inner) continue;
      if (inner.type === 'text' && typeof inner.text === 'string') {
        parts.push({ type: 'text', text: inner.text });
      } else {
        const image = embeddedImage(inner);
        if (image) parts.push({ type: 'image', src: image.src, name: image.name });
      }
    }
  }
  return parts;
}

function normalizeRawStatus(raw: unknown): ToolCallItem['status'] | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'success' || s === 'succeeded') return 'completed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (
    s === 'failed' ||
    s === 'error' ||
    s === 'errored' ||
    s === 'rejected'
  ) {
    return 'failed';
  }
  if (s === 'in_progress' || s === 'running' || s === 'executing') return 'in_progress';
  if (s === 'pending' || s === 'queued' || s === 'waiting') return 'pending';
  return undefined;
}

function commandExitCode(value: unknown): number | undefined {
  if (typeof value === 'string' && /^-?\d+$/.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function toolOutcome(
  reported: ToolCallItem['status'] | undefined,
  previous: ToolCallItem | undefined,
  isCommand: boolean,
  rawOutput: unknown,
): Pick<ToolCallItem, 'status' | 'exitCode'> {
  const out = rawOutput && typeof rawOutput === 'object' ? rawOutput as Record<string, unknown> : {};
  const code = isCommand ? commandExitCode(out.exit_code ?? out.exitCode) : undefined;
  const exitCode = previous?.exitCode !== undefined && previous.exitCode !== 0
    ? previous.exitCode : code ?? previous?.exitCode;
  const explicitError = out.isError === true || out.is_error === true || out.ok === false || out.success === false ||
    (typeof out.error === 'string' && out.error.trim() !== '') || (out.error != null && typeof out.error === 'object') ||
    normalizeRawStatus(out.status) === 'failed';

  // One call ID has one outcome. A retry has its own ID, while late updates
  // to this ID may contain just output or a generic "completed" notification.
  if (reported === 'failed' || previous?.status === 'failed' || explicitError || (exitCode !== undefined && exitCode !== 0)) {
    return { status: 'failed', exitCode };
  }
  if (reported === 'cancelled' || previous?.status === 'cancelled' || normalizeRawStatus(out.status) === 'cancelled') {
    return { status: 'cancelled', exitCode };
  }
  if (exitCode === 0) return { status: 'completed', exitCode };
  if (reported === 'completed' || previous?.status === 'completed') return { status: isCommand ? 'unconfirmed' : 'completed' };
  return { status: previous?.status === 'unconfirmed' ? 'unconfirmed' : reported ?? previous?.status ?? 'in_progress' };
}

const INITIAL_VERB = pickThinkingVerb();


export interface Conversation {
  id: string;
  cwd: string;
  title: string;
  entries: TranscriptEntry[];
  plan: PlanEntry[];
  usage: UsageInfo;
  config: ConfigOption[];
  commands: SlashCommandItem[];
  turn: number | null;
  startedAt: number | null;
  updatedAt: number;
  cancelling: boolean;
  verb: ThinkingVerb;
  activity: string;
}

export function conversation(id: string, cwd: string, title: string): Conversation {
  return {
    id, cwd, title, entries: [], plan: [], usage: { used: 0, size: 1_048_576 },
    config: DEFAULT_CONFIG_OPTIONS, commands: DEFAULT_ACP_COMMANDS, turn: null, startedAt: null,
    updatedAt: Date.now(), cancelling: false, verb: INITIAL_VERB, activity: INITIAL_VERB.active + '…'
  };
}

// A thought can end before the turn does. Keep finished entries unchanged so a
// user's decision to reopen one survives subsequent events.
export function finishThinking(entries: TranscriptEntry[]): TranscriptEntry[] {
  if (!entries.some(entry => entry.kind === 'thought' && entry.streaming)) return entries;
  const completedAt = Date.now();
  return entries.map(entry => entry.kind === 'thought' && entry.streaming
    ? { ...entry, streaming: false, completedAt }
    : entry);
}

// Close any open streaming assistant text segment before a non-assistant entry
// (tool call, thought, plan, image, permission, notice, etc.) begins.
export function finishAssistant(entries: TranscriptEntry[]): TranscriptEntry[] {
  if (!entries.some(entry => entry.kind === 'assistant' && entry.streaming)) return entries;
  const completedAt = Date.now();
  return entries.map(entry => entry.kind === 'assistant' && entry.streaming
    ? { ...entry, streaming: false, completedAt: entry.completedAt ?? completedAt }
    : entry);
}

export function finishStreamingEntries(entries: TranscriptEntry[]): TranscriptEntry[] {
  if (!entries.some(entry => (entry.kind === 'thought' || entry.kind === 'assistant') && entry.streaming)) {
    return entries;
  }
  const completedAt = Date.now();
  return entries.map(entry =>
    (entry.kind === 'thought' || entry.kind === 'assistant') && entry.streaming
      ? { ...entry, streaming: false, completedAt: entry.completedAt ?? completedAt }
      : entry
  );
}

export function isCompactPrompt(text: string): boolean {
  return /^\/compact(?:\s|$)/i.test(text.trim());
}

export function hasPendingPermission(view: Conversation | undefined): boolean {
  if (!view || view.turn === null) return false;
  return view.entries.some((entry) => entry.kind === 'permission' && !entry.permission.resolved);
}

export function beginPromptTurn(
  view: Conversation,
  reqId: number,
  text: string,
  attachments?: AttachmentItem[],
  now = Date.now(),
): Conversation {
  const userEntry: TranscriptEntry = {
    id: uid('u'),
    kind: 'user',
    text,
    attachments,
    timestamp: now,
  };
  if (isCompactPrompt(text)) {
    const beforeUsed = view.usage.compacted
      ? view.usage.previousUsed
      : view.usage.used > 0
        ? view.usage.used
        : undefined;
    const beforeSize = view.usage.size || view.usage.previousSize || 1_048_576;
    const compactEntry: TranscriptEntry = {
      id: uid('cmp'),
      kind: 'compact',
      compact: {
        status: 'running',
        startedAt: now,
        beforeUsed,
        beforeSize,
      },
    };
    return {
      ...view,
      plan: [],
      turn: reqId,
      cancelling: false,
      startedAt: now,
      updatedAt: now,
      activity: 'Compacting context…',
      usage: {
        used: view.usage.used,
        size: beforeSize,
        compacting: true,
        compacted: false,
        previousUsed: beforeUsed,
        previousSize: beforeSize,
      },
      entries: [...view.entries, userEntry, compactEntry],
    };
  }
  return {
    ...view,
    plan: [],
    turn: reqId,
    cancelling: false,
    startedAt: now,
    updatedAt: now,
    entries: [...view.entries, userEntry],
  };
}

export function annotateReplayedCompactions(view: Conversation): Conversation {
  const entries = view.entries;
  if (entries.length === 0) return view;
  const out: TranscriptEntry[] = [];
  let changed = false;
  let lastTurnWasCompact = false;
  let lastCompactIdx = -1;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    out.push(entry);
    if (entry.kind !== 'user' || !isCompactPrompt(entry.text)) continue;

    let turnEnd = i + 1;
    let hasOutcome = false;
    while (turnEnd < entries.length && entries[turnEnd].kind !== 'user') {
      const k = entries[turnEnd].kind;
      if (k === 'compact' || k === 'assistant' || k === 'tool') {
        hasOutcome = true;
      }
      turnEnd++;
    }
    const isLastTurn = turnEnd === entries.length;
    if (!hasOutcome) {
      const prevUsed = isLastTurn && view.usage.used > 0 ? view.usage.used : undefined;
      const prevSize = view.usage.size || 1_048_576;
      out.push({
        id: uid('cmp'),
        kind: 'compact',
        compact: {
          status: 'completed',
          startedAt: entry.timestamp,
          completedAt: entry.timestamp,
          beforeUsed: prevUsed,
          beforeSize: prevUsed ? prevSize : undefined,
          replayed: true,
        },
      });
      lastCompactIdx = out.length - 1;
      changed = true;
      if (isLastTurn) {
        lastTurnWasCompact = true;
      }
    }
  }

  if (!changed) return view;
  let nextUsage = view.usage;
  if (lastTurnWasCompact && lastCompactIdx >= 0) {
    const prevUsed = view.usage.used > 0 ? view.usage.used : view.usage.previousUsed;
    const prevSize = view.usage.size || view.usage.previousSize || 1_048_576;
    nextUsage = {
      used: 0,
      size: prevSize,
      compacting: false,
      compacted: true,
      previousUsed: prevUsed,
      previousSize: prevSize,
    };
  }
  return { ...view, entries: out, usage: nextUsage };
}

export function finishTurn(
  view: Conversation,
  result: { stopReason?: string; usage?: TurnUsage; errorMessage?: string } = {},
): Conversation {
  const now = Date.now();
  const baseEntries = finishThinking(view.entries);
  let lastUserIdx = -1;
  for (let i = baseEntries.length - 1; i >= 0; i--) {
    if (baseEntries[i].kind === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  let finalAssistantIdx = -1;
  for (let i = baseEntries.length - 1; i > lastUserIdx; i--) {
    if (baseEntries[i].kind === 'assistant') {
      finalAssistantIdx = i;
      break;
    }
  }
  let runningCompactEntry: Extract<TranscriptEntry, { kind: 'compact' }> | undefined;
  for (let i = baseEntries.length - 1; i >= 0; i--) {
    const e = baseEntries[i];
    if (e.kind === 'compact' && e.compact.status === 'running') {
      runningCompactEntry = e;
      break;
    }
  }
  const compactFailed = result.stopReason === 'cancelled' || result.stopReason === 'error';
  let nextUsage = view.usage;
  if (runningCompactEntry || view.usage.compacting) {
    if (compactFailed) {
      nextUsage = {
        used: view.usage.used,
        size: view.usage.size || 1_048_576,
        compacting: false,
        compacted: false,
      };
    } else {
      const prevUsed =
        runningCompactEntry?.compact.beforeUsed ??
        (view.usage.used > 0 ? view.usage.used : view.usage.previousUsed);
      const prevSize =
        runningCompactEntry?.compact.beforeSize ??
        (view.usage.size || view.usage.previousSize || 1_048_576);
      nextUsage = {
        used: 0,
        size: prevSize,
        compacting: false,
        compacted: true,
        previousUsed: prevUsed,
        previousSize: prevSize,
      };
    }
  }
  return {
    ...view, turn: null, cancelling: false, startedAt: null, updatedAt: now, usage: nextUsage,
    entries: baseEntries.map((entry, i) => {
      if (entry.kind === 'compact' && entry.compact.status === 'running') {
        if (result.stopReason === 'cancelled') {
          return {
            ...entry,
            compact: {
              ...entry.compact,
              status: 'cancelled',
              completedAt: now,
              detail: 'Interrupted before checkpoint finished',
            },
          };
        }
        if (result.stopReason === 'error') {
          return {
            ...entry,
            compact: {
              ...entry.compact,
              status: 'error',
              completedAt: now,
              detail: result.errorMessage || 'Compaction failed',
            },
          };
        }
        const beforeUsed =
          entry.compact.beforeUsed ??
          (view.usage.used > 0 ? view.usage.used : view.usage.previousUsed);
        const beforeSize =
          entry.compact.beforeSize ??
          (view.usage.size || view.usage.previousSize || 1_048_576);
        const summaryTokens =
          result.usage?.outputTokens && result.usage.outputTokens > 0
            ? result.usage.outputTokens
            : entry.compact.summaryTokens;
        return {
          ...entry,
          compact: {
            ...entry.compact,
            status: 'completed',
            completedAt: now,
            beforeUsed,
            beforeSize,
            summaryTokens,
          },
        };
      }
      if (entry.kind === 'assistant') {
        if (i === finalAssistantIdx) {
          return {
            ...entry,
            streaming: false,
            completedAt: entry.completedAt ?? now,
            usage: result.usage ?? entry.usage,
            stopReason: result.stopReason ?? entry.stopReason,
          };
        }
        if (entry.streaming) {
          return {
            ...entry,
            streaming: false,
            completedAt: entry.completedAt ?? now,
          };
        }
        return entry;
      }
      if (entry.kind === 'permission' && !entry.permission.resolved) {
        return {
          ...entry, permission: {
            ...entry.permission,
            resolved: { optionId: '', optionName: 'Cancelled', cancelled: true }
          }
        };
      }
      if (
        entry.kind === 'tool' &&
        (entry.tool.status === 'in_progress' || entry.tool.status === 'pending')
      ) {
        return {
          ...entry,
          tool: {
            ...entry.tool,
            status: 'unconfirmed',
            completedAt: entry.tool.completedAt ?? now,
          },
        };
      }
      return entry;
    }),
  };
}

// Both ACP plan events and Antigravity's update_steps tool send full snapshots.
function readPlan(raw: unknown, textKey: 'content' | 'title'): PlanEntry[] | undefined {
  if (!Array.isArray(raw)) return;
  const steps: PlanEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item[textKey] !== 'string' || !item[textKey].trim() || typeof item.status !== 'string') return;
    steps.push({ content: item[textKey], status: item.status === 'done' ? 'completed' : item.status });
  }
  return steps;
}

function applyPlan(view: Conversation, steps: PlanEntry[]): Conversation {
  const entries = finishStreamingEntries(view.entries).slice();
  const index = entries.findLastIndex(e => e.kind === 'plan' || e.kind === 'user');
  const existing = entries[index];
  if (existing?.kind === 'plan') {
    if (steps.length) entries[index] = { ...existing, steps };
    else entries.splice(index, 1);
  } else if (steps.length) {
    entries.push({ kind: 'plan', id: uid('plan'), steps });
  }
  return { ...view, entries, plan: steps };
}

export function applyUpdate(view: Conversation, params: Record<string, unknown>): Conversation {
  const update = (params?.update ?? {}) as Record<string, unknown>;
  const kind = String(update.sessionUpdate || '');

  if (kind === 'config_option_update' && Array.isArray(update.configOptions)) {
    return { ...view, config: update.configOptions as ConfigOption[] };
  }

  if (kind === 'available_commands_update' && Array.isArray(update.availableCommands)) {
    const cmds = (update.availableCommands as Array<{ name: string; description?: string }>).map(
      (c) => ({
        name: c.name,
        description: c.description || '',
        source: 'acp' as const,
        kind: classifySlashCommand({ name: c.name, source: 'acp' }),
      })
    );
    return { ...view, commands: cmds };
  }

  if (kind === 'usage_update') {
    const used = Number(update.used || 0);
    const size = Number(update.size || view.usage.size || 1_048_576);

    if (view.usage.compacting) {
      const nextBeforeUsed = Math.max(view.usage.previousUsed ?? 0, used) || undefined;
      let entries = view.entries;
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry.kind === 'compact' && entry.compact.status === 'running') {
          const updatedBefore = Math.max(entry.compact.beforeUsed ?? 0, used) || undefined;
          if (updatedBefore !== entry.compact.beforeUsed || size !== entry.compact.beforeSize) {
            entries = entries.slice();
            entries[i] = {
              ...entry,
              compact: {
                ...entry.compact,
                beforeUsed: updatedBefore,
                beforeSize: size,
              },
            };
          }
          break;
        }
      }
      return {
        ...view,
        entries,
        usage: {
          used,
          size,
          compacting: true,
          compacted: false,
          previousUsed: nextBeforeUsed,
          previousSize: size,
        },
      };
    }

    if (view.usage.compacted) {
      const prevUsed = view.usage.previousUsed;
      const clearlyLowered = Boolean(used > 0 && prevUsed && used < prevUsed * 0.7);
      const isPostCompactTurn = view.turn !== null;
      if (!isPostCompactTurn && !clearlyLowered) {
        // Ignore late pre-compaction usage_update packets arriving right after /compact finishes.
        if (!prevUsed && used > 0) {
          let entries = view.entries;
          for (let i = entries.length - 1; i >= 0; i--) {
            const entry = entries[i];
            if (entry.kind === 'compact' && entry.compact.status === 'completed' && !entry.compact.beforeUsed) {
              entries = entries.slice();
              entries[i] = {
                ...entry,
                compact: { ...entry.compact, beforeUsed: used, beforeSize: size },
              };
              break;
            }
          }
          return {
            ...view,
            entries,
            usage: {
              ...view.usage,
              size,
              previousUsed: used,
              previousSize: size,
            },
          };
        }
        return view;
      }

      // First real post-compaction measurement: clear compacted badge and backfill afterUsed.
      let entries = view.entries;
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (entry.kind === 'compact' && entry.compact.status === 'completed' && entry.compact.afterUsed === undefined) {
          entries = entries.slice();
          entries[i] = {
            ...entry,
            compact: {
              ...entry.compact,
              afterUsed: used,
              afterSize: size,
            },
          };
          break;
        }
      }
      return {
        ...view,
        entries,
        usage: {
          used,
          size,
          compacting: false,
          compacted: false,
        },
      };
    }

    return {
      ...view,
      usage: { used, size },
    };
  }

  if (kind === 'session_info_update' && typeof update.title === 'string') {
    return { ...view, title: update.title };
  }

  if (kind === 'plan') {
    const steps = readPlan(update.entries, 'content');
    return steps ? applyPlan(view, steps) : view;
  }

  if (kind === 'user_message_chunk') {
    const content = (update.content ?? {}) as Record<string, unknown>;
    const text = typeof content.text === 'string' ? content.text : '';
    const image = embeddedImage(content);
    const attachment = image && { id: uid('att'), kind: 'image' as const, name: image.name, mimeType: image.mimeType,
      size: Math.floor(image.base64.replace(/=+$/, '').length * 3 / 4), base64: image.base64, previewUrl: image.src };
    if (!text && !attachment) return view;
    const prev = view.entries;
    const last = prev[prev.length - 1];
    const startsNewTurnAfterCompact =
      Boolean(last && last.kind === 'user' && /^\/compact$/i.test(last.text.trim()) && text.length > 0 && !/^\s/.test(text));
    if (last && last.kind === 'user' && !startsNewTurnAfterCompact) {
      const entries = prev.slice();
      entries[entries.length - 1] = { ...last, text: last.text + text,
        attachments: attachment ? [...(last.attachments ?? []), attachment] : last.attachments };
      return { ...view, entries };
    }
    return { ...view, plan: [], entries: [...finishStreamingEntries(prev), { id: uid('u'), kind: 'user', text, timestamp: Date.now(),
      attachments: attachment ? [attachment] : undefined }] };
  }

  if (kind === 'agent_thought_chunk') {
    const content = (update.content ?? {}) as Record<string, unknown>;
    const text = typeof content.text === 'string' ? content.text : '';
    if (!text) return view;
    const v = view.verb;
    view = { ...view, activity: v.active + '…' };
    const prev = view.entries;
    const last = prev[prev.length - 1];
    if (last && last.kind === 'thought' && last.streaming) {
      const entries = prev.slice();
      entries[entries.length - 1] = { ...last, text: last.text + text };
      return { ...view, entries };
    }
    return {
      ...view, entries: [
        ...finishAssistant(prev),
        { id: uid('th'), kind: 'thought', text, startedAt: Date.now(), streaming: true, verb: v },
      ]
    };
  }

  if (kind === 'agent_message_chunk') {
    // Adjacent output chunks extend the same answer. Any prior thought was
    // already closed when that answer began.
    const content = (update.content ?? {}) as Record<string, unknown>;
    const image = embeddedImage(content);
    if (image) {
      return {
        ...view,
        entries: [...finishStreamingEntries(view.entries), { id: uid('img'), kind: 'image', src: image.src, name: image.name }],
      };
    }
    const tail = view.entries.at(-1);
    const closed = tail?.kind === 'assistant' && tail.streaming ? view.entries : finishStreamingEntries(view.entries);
    const text = typeof content.text === 'string' ? content.text : '';
    if (!text) return closed === view.entries ? view : { ...view, entries: closed };
    const v = view.verb;
    view = { ...view, activity: v.active + '…' };
    const last = closed[closed.length - 1];
    if (last && last.kind === 'assistant' && last.streaming) {
      const entries = closed.slice();
      entries[entries.length - 1] = { ...last, text: last.text + text };
      return { ...view, entries };
    }
    return {
      ...view, entries: [
        ...closed,
        { id: uid('a'), kind: 'assistant', text, streaming: true, startedAt: Date.now(), verb: v },
      ]
    };
  }

  if (kind === 'tool_call' || kind === 'tool_call_update') {
    const toolCallId = String(update.toolCallId || uid('tc'));
    const existingIdx = view.entries.findIndex(e => e.kind === 'tool' && e.tool.toolCallId === toolCallId);
    const entry = view.entries[existingIdx];
    const previous = entry?.kind === 'tool' ? entry.tool : undefined;
    // ACP tool updates are partial: a final content chunk need not repeat the status.
    const explicitStatus = normalizeRawStatus(update.status);
    const name = String(update.name || previous?.name || 'tool');
    const title = String(update.title || previous?.title || name);
    const toolKind = typeof update.kind === 'string' ? update.kind : previous?.kind;
    const outputParts = parseToolContent(update.content);
    const rawOut = update.rawOutput as Record<string, unknown> | undefined;
    if (outputParts.length === 0 && rawOut && typeof rawOut.output === 'string') {
      outputParts.push({ type: 'text', text: rawOut.output });
    }
    const mergedRawOutput = update.rawOutput ?? previous?.rawOutput;
    const mergedOutputParts = outputParts.length > 0 ? outputParts : (previous?.outputParts ?? []);
    const isCommand = toolKind === 'execute' || ['run_command', 'bash', 'shell'].includes(name.toLowerCase());
    const { status, exitCode } = toolOutcome(explicitStatus, previous, isCommand, mergedRawOutput);

    if (status === 'in_progress') {
      view = { ...view, activity: `Executing ${name}…` };
    } else if (status === 'pending') {
      view = { ...view, activity: 'Awaiting tool execution…' };
    }

    const args = (update.args ?? update.rawInput ?? previous?.args) as ToolCallItem['args'];
    const isPlanTool = name === 'update_steps' || title === 'Run update_steps';
    const steps = isPlanTool && status === 'completed' && !previous?.planApplied ? readPlan(args?.steps, 'title') : undefined;
    const tool: ToolCallItem = {
      toolCallId, name, title, kind: toolKind, status, exitCode, args,
      planApplied: previous?.planApplied || steps !== undefined,
      rawOutput: mergedRawOutput,
      outputParts: mergedOutputParts,
      startedAt: previous?.startedAt ?? Date.now(),
      completedAt: status !== 'in_progress' && status !== 'pending' ? previous?.completedAt ?? Date.now() : undefined,
    };
    const closeOpenAssistant = !previous || status === 'in_progress' || status === 'pending';
    const entries = (closeOpenAssistant ? finishStreamingEntries(view.entries) : finishThinking(view.entries)).slice();
    const row: TranscriptEntry = { id: entry?.id ?? `tool_${toolCallId}`, kind: 'tool', tool };
    if (previous) entries[existingIdx] = row;
    else entries.push(row);
    const next = { ...view, entries };
    return steps ? applyPlan(next, steps) : next;
  }
  return view;
}
