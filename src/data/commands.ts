import {
  NEW_SESSION_MODE,
  type ConfigOption,
  type SlashCommandItem,
  type SlashCommandKind,
} from '../types/acp';

export const ACP_WORKFLOW_COMMAND_NAMES = new Set([
  'goal',
  'compact',
  'schedule',
  'browser',
  'plan',
  'grill-me',
  'teamwork',
  'learn',
  'boost',
  'swarm',
]);

export function classifySlashCommand(
  cmd: Pick<SlashCommandItem, 'name' | 'source' | 'kind'>,
): SlashCommandKind {
  if (cmd.kind === 'skill' || cmd.kind === 'command' || cmd.kind === 'tui') {
    return cmd.kind;
  }
  if (cmd.source === 'tui') return 'tui';
  if (ACP_WORKFLOW_COMMAND_NAMES.has(cmd.name.toLowerCase())) return 'command';
  return 'skill';
}

export function slashCommandBadgeMeta(kind: SlashCommandKind): { label: string; glyph: string } {
  if (kind === 'skill') return { label: 'SKILL', glyph: '✦' };
  if (kind === 'command') return { label: 'CMD', glyph: '◈' };
  return { label: 'TUI', glyph: '▪' };
}

export interface ExtractSlashCommandOptions {
  /** Also match a command at end-of-string or before a newline (for sent/queued/edited prompts). */
  allowEndOfText?: boolean;
}

/**
 * Peels leading `/<known-command>` tokens from prompt text.
 * During live typing (`allowEndOfText: false`), requires trailing space/tab so
 * partial commands stay editable in the SlashMenu. For sent, queued, or edited
 * messages (`allowEndOfText: true`), also matches commands followed by newline
 * or end-of-string.
 */
export function extractLeadingSlashCommands(
  raw: string,
  catalog: SlashCommandItem[],
  options: ExtractSlashCommandOptions = {},
): { extracted: SlashCommandItem[]; remainder: string } {
  const allowEndOfText = options.allowEndOfText === true;
  const initial = allowEndOfText ? raw.trimStart() : raw;
  if (!initial.startsWith('/') || catalog.length === 0) {
    return { extracted: [], remainder: raw };
  }
  const byName = new Map<string, SlashCommandItem>();
  for (const item of catalog) {
    const key = item.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, item);
  }
  const extracted: SlashCommandItem[] = [];
  let rest = initial;
  const tokenRe = allowEndOfText
    ? /^\/([a-z0-9:._-]+)(?:([ \t]+|\r?\n+)([\s\S]*)|()())$/i
    : /^\/([a-z0-9:._-]+)([ \t]+)([\s\S]*)$/i;
  while (rest.startsWith('/')) {
    const match = tokenRe.exec(rest);
    if (!match) break;
    const found = byName.get(match[1].toLowerCase());
    if (!found) break;
    extracted.push({ ...found, kind: classifySlashCommand(found) });
    rest = match[3] ?? '';
  }
  if (extracted.length === 0) {
    return { extracted: [], remainder: raw };
  }
  return { extracted, remainder: rest };
}

export const DEFAULT_CONFIG_OPTIONS: ConfigOption[] = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gemini-4-neon',
    options: [
      { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
      { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
      { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
      { value: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
      { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
    ],
  },
  {
    id: 'thought_level',
    name: 'Thinking Level',
    category: 'thought_level',
    type: 'select',
    currentValue: 'high',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
      { value: 'xhigh', name: 'Extra' },
    ],
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: NEW_SESSION_MODE,
    options: [
      {
        value: 'default',
        name: 'Default',
        description: 'Ask before edits and commands, per your permission settings.',
      },
      {
        value: 'accept-edits',
        name: 'Accept edits',
        description: 'Approve file edits in the workspace without asking.',
      },
      {
        value: 'auto',
        name: 'Auto',
        description: 'Approve edits and safe commands; ask before irreversible actions.',
      },
      {
        value: 'plan',
        name: 'Plan',
        description: 'Plan carefully before executing a task.',
      },
    ],
  },
];

export const TUI_LOCAL_COMMANDS: SlashCommandItem[] = [
  { name: 'model', description: 'Switch active model (/model or /model <name>)', source: 'tui' },
  { name: 'effort', description: 'Set thinking effort (/effort low|medium|high|extra)', source: 'tui' },
  { name: 'mode', description: 'Switch or cycle execution mode (/mode default|accept-edits|auto|plan)', source: 'tui' },
  { name: 'new', description: 'Start a clean conversation in the current workspace', source: 'tui' },
  { name: 'clear', description: 'Clear transcript view and start a fresh session', source: 'tui' },
  { name: 'resume', description: 'Open interactive picker to resume a past conversation', source: 'tui' },
  { name: 'fork', description: 'Clone the active session into an independent branch', source: 'tui' },
  { name: 'git', description: 'Open the Git Workbench (diff, stage, commit, log, branches, stash)', source: 'tui' },
  { name: 'diff', description: 'Open the interactive Git diff & changed files inspector', source: 'tui' },
  { name: 'context', description: 'Inspect context window token utilization & cache ratio', source: 'tui' },
  { name: 'usage', description: 'Show live Antigravity account quota & reset timers (agy usage)', source: 'tui' },
  { name: 'workspace', description: 'Add a workspace folder via Finder or /workspace <path>', source: 'tui' },
  { name: 'settings', description: 'Open Antigravity settings menu (⌘,)', source: 'tui' },
  { name: 'config', description: 'Alias for /settings — open Antigravity configuration', source: 'tui' },
  { name: 'permissions', description: 'Manage command allowlist, denylist & trusted workspaces', source: 'tui' },
  { name: 'security', description: 'Inspect sandbox, execution mode & file access policies', source: 'tui' },
  { name: 'fonts', description: 'Open Font & Appearance settings (text/code fonts, size)', source: 'tui' },
  { name: 'status', description: 'Show Antigravity backend version, tier, plugins & paths', source: 'tui' },
  { name: 'theme', description: 'Switch or cycle palette (/theme amber|paper|arasaka)', source: 'tui' },
  { name: 'lang', description: 'Switch interface language (/lang en|zh)', source: 'tui' },
  { name: 'width', description: 'Set transcript width (/width 84ch|108ch|140ch|full)', source: 'tui' },
  { name: 'crt', description: 'Toggle CRT phosphor scanlines & terminal dot matrix', source: 'tui' },
  { name: 'fx', description: 'Set or cycle ambient effects (/fx full|calm|off)', source: 'tui' },
  { name: 'boot', description: 'Replay the CRT power-on boot sequence', source: 'tui' },
  { name: 'font', description: 'Toggle typography between TUI Mono and Hybrid Prose', source: 'tui' },
  { name: 'scope', description: 'Open the right-side Physics Observatory & Telemetry rail', source: 'tui' },
  { name: 'art', description: 'Advance ambient physics observatory to the next animation', source: 'tui' },
  { name: 'help', description: 'Show keyboard shortcuts & Antigravity TUI bindings', source: 'tui' },
  { name: 'shortcuts', description: 'Open keyboard shortcuts & Antigravity TUI bindings reference', source: 'tui' },
];

export const DEFAULT_ACP_COMMANDS: SlashCommandItem[] = [
  { name: 'plan', description: 'Design a rigorous implementation plan before modifying files', source: 'acp', kind: 'command' },
  { name: 'compact', description: 'Compress conversation history into a clean checkpoint', source: 'acp', kind: 'command' },
  { name: 'goal', description: 'Run autonomously until the stated goal is fully verified', source: 'acp', kind: 'command' },
  { name: 'grill-me', description: 'Align on design trade-offs through a quick structured interview', source: 'acp', kind: 'command' },
  { name: 'boost', description: 'Deep multi-perspective reasoning with rigorous verification', source: 'acp', kind: 'command' },
  { name: 'teamwork', description: 'Coordinate parallel subagents across independent tasks', source: 'acp', kind: 'command' },
  { name: 'swarm', description: 'Coordinate a swarm team (/swarm <goal> or /swarm board)', source: 'acp', kind: 'command' },
  { name: 'schedule', description: 'Set up a recurring cron check or delayed timer', source: 'acp', kind: 'command' },
];
