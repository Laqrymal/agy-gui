import type { ThinkingVerb } from '../data/thinkingVerbs.js';

export type ThemeId = 'obsidian-amber' | 'chalkboard-light' | 'arasaka';
export type FontMode = 'tui-mono' | 'hybrid-prose';
export type ConversationWidth = 'compact' | 'standard' | 'wide' | 'full';
export type InspectorTab = 'scope' | 'swarm' | 'diff' | 'context' | 'usage' | 'shortcuts' | null;

export const NEW_SESSION_MODE = 'auto';

export interface ConfigOptionChoice {
  value: string;
  name: string;
  description?: string;
}

export interface ConfigOption {
  id: string;
  name: string;
  category?: string;
  type: 'select' | string;
  currentValue: string;
  options: ConfigOptionChoice[];
}

export type SlashCommandKind = 'skill' | 'command' | 'tui';

export interface SlashCommandItem {
  name: string;
  description: string;
  source?: 'acp' | 'tui';
  kind?: SlashCommandKind;
}

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  title: string;
  updatedAt: string;
  forked?: boolean;
}

export interface PendingSessionInfo {
  action: 'session_new' | 'session_load' | 'session_fork';
  cwd: string;
  sessionId?: string;
  title?: string;
  isStartup?: boolean;
  standalone?: boolean;
}

export interface UsageInfo {
  used: number;
  size: number;
  /** True while a /compact checkpoint turn is actively running */
  compacting?: boolean;
  /** True after /compact finishes until the next turn reports real post-compaction usage */
  compacted?: boolean;
  /** Last known token usage right before compaction, for tooltips and delta display */
  previousUsed?: number;
  previousSize?: number;
}

export interface CompactEntryData {
  status: 'running' | 'completed' | 'cancelled' | 'error';
  startedAt: number;
  completedAt?: number;
  beforeUsed?: number;
  beforeSize?: number;
  afterUsed?: number;
  afterSize?: number;
  summaryTokens?: number;
  detail?: string;
  replayed?: boolean;
}

export interface TurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
}

export interface AttachmentItem {
  id: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  size: number;
  /** Base64 data without data URL prefix for images */
  base64?: string;
  /** Preview data URL for images */
  previewUrl?: string;
  /** Text content for code/text files */
  textContent?: string;
  /** Optional absolute or relative path */
  path?: string;
}

export interface QueuedPromptItem {
  id: string;
  text: string;
  attachments: AttachmentItem[];
  queuedAt: number;
  steering?: boolean;
}

export interface QuoteItem {
  id: string;
  /** Exact quoted text with KaTeX formulas preserved as $...$ / $$...$$ TeX */
  text: string;
  /** Optional user comment specifically for this quote */
  comment: string;
  /** Source role of the quoted message, if known */
  source?: 'assistant' | 'user';
}

export interface ToolDiffContent {
  type: 'diff';
  path: string;
  oldText?: string;
  newText?: string;
}

export interface ToolTextContent {
  type: 'text';
  text: string;
}

export type ToolOutputPart = ToolDiffContent | ToolTextContent | { type: 'image'; src: string; name: string };

export interface ToolCallItem {
  toolCallId: string;
  name: string;
  title: string;
  kind?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'unconfirmed';
  exitCode?: number;
  planApplied?: boolean;
  args?: Record<string, unknown>;
  rawOutput?: unknown;
  outputParts: ToolOutputPart[];
  startedAt: number;
  completedAt?: number;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface PermissionRequest {
  requestId: string;
  sessionId: string;
  toolCall: {
    toolCallId?: string;
    name?: string;
    title?: string;
    kind?: string;
    args?: Record<string, unknown>;
    rawInput?: Record<string, unknown>;
  };
  options: PermissionOption[];
  resolved?: {
    optionId: string;
    optionName: string;
    kind?: string;
    cancelled?: boolean;
  };
}

export interface PlanEntry {
  content: string;
  priority?: string;
  status: 'pending' | 'in_progress' | 'completed' | string;
}

export type TranscriptEntry =
  | { kind: 'plan'; id: string; steps: PlanEntry[] }
  | { id: string; kind: 'image'; src: string; name: string }
  | {
      id: string;
      kind: 'user';
      text: string;
      attachments?: AttachmentItem[];
      timestamp: number;
    }
  | {
      id: string;
      kind: 'thought';
      text: string;
      startedAt: number;
      completedAt?: number;
      streaming?: boolean;
      verb?: ThinkingVerb;
    }
  | {
      id: string;
      kind: 'tool';
      tool: ToolCallItem;
    }
  | {
      id: string;
      kind: 'permission';
      permission: PermissionRequest;
    }
  | {
      id: string;
      kind: 'assistant';
      text: string;
      streaming?: boolean;
      startedAt: number;
      completedAt?: number;
      usage?: TurnUsage;
      stopReason?: string;
      verb?: ThinkingVerb;
    }
  | {
      id: string;
      kind: 'turn_diff';
      promptId?: string;
      cwd: string;
      diff: TurnGitDiff;
    }
  | {
      id: string;
      kind: 'compact';
      compact: CompactEntryData;
    }
  | {
      id: string;
      kind: 'system';
      level: 'info' | 'warning' | 'error';
      text: string;
      timestamp: number;
    };

export interface WorkspaceFileEntry {
  path: string;
  relativePath: string;
  name: string;
  ext: string;
  size: number;
}

export interface GitDiffFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  diff: string;
  staged?: boolean;
  oldPath?: string;
}

export interface GitDiffResponse {
  isGitRepo: boolean;
  branch?: string;
  files: GitDiffFile[];
  error?: string;
}

export interface TurnGitDiff {
  source?: 'git' | 'tool';
  branch?: string;
  beforeTree?: string;
  afterTree?: string;
  capturedAt: number;
  files: GitDiffFile[];
  totalAdditions: number;
  totalDeletions: number;
  reverted?: boolean;
}

export interface GitStatusResponse {
  isGitRepo: boolean;
  repoRoot?: string;
  branch?: string;
  detached?: boolean;
  headSha?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  staged: GitDiffFile[];
  unstaged: GitDiffFile[];
  error?: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  upstream?: string;
  ahead?: number;
  behind?: number;
  subject?: string;
}

export interface GitCommitInfo {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
  refs?: string;
}

export interface GitStashEntry {
  ref: string;
  index: number;
  message: string;
  relativeDate: string;
}

export interface GitPreferences {
  enabled: boolean;
  showPromptDiff: boolean;
  autoExpandPromptDiff: boolean;
  showStatusBarBranch: boolean;
  includeUntracked: boolean;
}

export interface QuotaBucket {
  id: string;
  name: string;
  description?: string;
  window: string;
  remaining_fraction: number;
  reset_time: string;
}

export interface QuotaGroup {
  name: string;
  description?: string;
  buckets: QuotaBucket[];
}

export interface QuotaUsageResponse {
  ok: boolean;
  description?: string;
  groups: QuotaGroup[];
  rawText?: string;
  fetchedAt: string;
  error?: string;
  stale?: boolean;
  refreshing?: boolean;
}

export type SwarmMemberState = 'working' | 'waiting' | 'stopped' | 'killed';

export interface SwarmMemberInfo {
  name: string;
  conversationId: string;
  role: 'coordinator' | 'worker' | string;
  state: SwarmMemberState;
  phase: string;
  wakeMode: string;
  model: string;
  workspaceMode: string;
  killed: boolean;
  lastReadSeq: number;
  waitSince: number;
  task?: string;
  lastPostSeq?: number;
  lastPostTime?: string;
}

export interface SwarmBoardPost {
  seq: number;
  agent: string;
  text: string;
  time: string;
  kind: string;
  requestId?: string;
  mentions: string[];
}

export interface SwarmPlanThread {
  id: string;
  title: string;
  goal: string;
  tasks: string[];
}

export interface SwarmPlanInfo {
  goalTitle: string;
  goalLine: string;
  tasks: Record<string, string>;
  threads: SwarmPlanThread[];
}

export interface SwarmSnapshot {
  swarmId: string;
  title: string;
  createdAt?: string;
  backend?: string;
  updatedAt: number;
  members: SwarmMemberInfo[];
  posts: SwarmBoardPost[];
  plan?: SwarmPlanInfo;
  counts: {
    working: number;
    waiting: number;
    stopped: number;
    killed: number;
    totalPosts: number;
  };
}

export type ToolExecutionPolicy =
  | 'always-proceed'
  | 'proceed-in-sandbox'
  | 'request-review'
  | 'strict';

export type AccessPolicy = 'allow' | 'ask' | 'deny';
export type QueuedMessagePolicy = 'send-immediately' | 'next-invocation';

export interface ProjectSettingsOverride {
  toolExecutionPolicy?: ToolExecutionPolicy;
  terminalSandbox?: boolean;
  nonWorkspaceFileAccess?: AccessPolicy;
  internetAccessPolicy?: AccessPolicy;
}

export interface AgySettingsData {
  /** Read-only mirror of Antigravity Desktop's security policy from ~/.gemini/config/config.json */
  desktopSecurity: {
    autoExecutionPolicy: ToolExecutionPolicy;
    terminalSandbox: boolean | null;
    nonWorkspaceFileAccessPolicy: AccessPolicy;
    permissionPreset?: string;
    configured: boolean;
  };
  /** Official CLI settings from ~/.gemini/antigravity-cli/settings.json */
  allowNonWorkspaceAccess: boolean;
  queuedMessages: QueuedMessagePolicy;
  verboseSteps: boolean;
  allowList: string[];
  denyList: string[];
  trustedWorkspaces: string[];
  /** GUI-local preferences stored in ~/.gemini/antigravity-cli/gui-settings.json */
  appearance?: Partial<AppearancePreferences>;
  git?: Partial<GitPreferences>;
  notifications: boolean;
  keepComputerAwake: boolean;
  autoCheckUpdates: boolean;
  workspaces: string[];
  sessionOrder?: string[];
  projectNotes: Record<string, { preferredWidth?: ConversationWidth }>;
  plugins: Array<{ name: string; enabled: boolean }>;
  remoteControlHostname?: string;
  configPaths?: {
    cliSettings: string;
    desktopConfig: string;
    guiSettings: string;
  };
}

export type Locale = 'en' | 'zh';

export interface AppearancePreferences {
  language: Locale;
  theme: ThemeId;
  fontMode: FontMode;
  textFont: string;
  codeFont: string;
  fontSize: number;
  textColor: string | null;
  textOpacity: number;
  interfaceOpacity: number;
  backdropBlur: number;
  conversationWidth: ConversationWidth;
  crtEnabled: boolean;
  fxLevel: 'full' | 'calm' | 'off';
}

export interface AuthMethodInfo {
  id: string;
  name: string;
  description?: string;
}

export interface AuthStatusResponse {
  ok: boolean;
  authenticated: boolean;
  cliMissing?: boolean;
  agentInfo?: { name: string; version: string };
  authMethods: AuthMethodInfo[];
  reason?: string;
}

export type TrayAction =
  | 'new-session'
  | 'command-palette'
  | 'toggle-left-sidebar'
  | 'toggle-right-sidebar'
  | 'inspector:scope'
  | 'inspector:diff'
  | 'inspector:context'
  | 'inspector:usage'
  | 'inspector:shortcuts'
  | 'open-settings';

declare global {
  interface Window {
    agyDesktop?: {
      isDesktop: boolean;
      platform: string;
      setWindowAppearance?: (interfaceOpacity: number, backdropBlur: number) => void;
      setLocale?: (locale: Locale) => void;
      onOpenSettings?: (cb: () => void) => () => void;
      onTrayAction?: (cb: (action: TrayAction) => void) => () => void;
      onQuoteText?: (cb: (text: string, source?: 'assistant' | 'user') => void) => () => void;
    };
  }
}

export interface ServerStateSnapshot {
  connected: boolean;
  acpReady: boolean;
  acpError?: string;
  agentInfo?: { name: string; version: string };
  tier?: { name: string; id: string };
  cwd: string;
  sessionId: string | null;
  sessionTitle: string;
  configOptions: ConfigOption[];
  availableCommands: SlashCommandItem[];
  usage: UsageInfo;
  plan: PlanEntry[];
  isStreaming: boolean;
  activeVerb: string;
}
