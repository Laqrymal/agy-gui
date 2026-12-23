import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AmbientFxLayer,
  BootSequence,
  FX_LEVELS,
  PaneLock,
  type FxLevel,
} from './components/AmbientFx';
import { ArasakaSpine } from './components/ArasakaSpine';
import { CommandPalette } from './components/CommandPalette';
import { DropOverlay } from './components/DropOverlay';
import { adjacentChatImage } from './components/ChatImage';
import { ImageLightbox, type Picture } from './components/ImageLightbox';
import { InputDock } from './components/InputDock';
import { InspectorDrawer } from './components/InspectorDrawer';
import { LoginScreen } from './components/LoginScreen';
import { ResizeHandle } from './components/ResizeHandle';
import { SettingsModal, type SettingsSection } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { isSwarmActive, SwarmBoardModal, SwarmStatusStrip } from './components/SwarmBoard';
import { TopBar } from './components/TopBar';
import { PlanTracker } from './components/PlanTracker';
import { Transcript } from './components/Transcript';
import { useAcpClient } from './hooks/useAcpClient';
import { useGitBadge, useGitPreferences } from './hooks/useGitPreferences';
import { clampValue, PANEL_LIMITS, usePanelLayout } from './hooks/usePanelLayout';
import { useSidebarMotion } from './hooks/useSidebarMotion';
import { useTokenRate } from './hooks/useTokenRate';
import { useAppearance } from './hooks/useAppearance';
import { useWindowFocused } from './components/TerminalWidgets';
import { LocaleProvider } from './i18n';
import { DEFAULT_APPEARANCE, resolveTextColorForTheme, THEMES, windowLayers } from './data/appearance';
import {
  isStandaloneWorkspacePath,
  mergeSessionOrder,
  normalizeWorkspacePath,
  reorderById,
  type DropPosition,
} from './data/workspaces';
import { imageFile, workspaceImageUrl } from './data/chatImages';
import {
  classifySlashCommand,
  extractLeadingSlashCommands,
} from './data/commands';
import { createQuoteItem, formatPromptWithQuotes } from './data/quotes';
import type {
  AttachmentItem,
  AuthStatusResponse,
  ConversationWidth,
  InspectorTab,
  Locale,
  QueuedMessagePolicy,
  QuoteItem,
  SlashCommandItem,
  SwarmMemberInfo,
  ThemeId,
  TrayAction,
  WorkspaceFileEntry,
} from './types/acp';

const MODE_ORDER = ['default', 'accept-edits', 'auto', 'plan'];

function quoteFont(name: string): string {
  const clean = name.replace(/["'\\;{}]/g, '').trim();
  if (!clean) return "'Maple Mono Normal'";
  return `'${clean}'`;
}

function buildTextFontStack(primary: string): string {
  const clean = primary.replace(/["'\\;{}]/g, '').trim() || DEFAULT_APPEARANCE.textFont;
  const extras = clean.startsWith('Maple Mono')
    ? `, '${clean} CN', '${clean} NF CN'`
    : `, 'Maple Mono Normal CN'`;
  return `${quoteFont(clean)}${extras}, 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, 'PingFang SC', 'Hiragino Sans GB', monospace`;
}

function buildCodeFontStack(primary: string): string {
  const clean = primary.replace(/["'\\;{}]/g, '').trim() || DEFAULT_APPEARANCE.codeFont;
  return `${quoteFont(clean)}, 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Monaco, Consolas, monospace`;
}

const MAX_TEXT_ATTACHMENT_CHARS = 180_000;
const MAX_TEXT_ATTACHMENT_BYTES = MAX_TEXT_ATTACHMENT_CHARS * 4;

async function fileToAttachment(file: File): Promise<AttachmentItem> {
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const isImage = file.type.startsWith('image/');

  if (isImage) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return {
      id,
      kind: 'image',
      name: file.name || `clipboard-${Date.now().toString().slice(-4)}.png`,
      mimeType: file.type || 'image/png',
      size: file.size,
      base64,
      previewUrl: dataUrl,
    };
  }

  const boundedSlice =
    file.size > MAX_TEXT_ATTACHMENT_BYTES ? file.slice(0, MAX_TEXT_ATTACHMENT_BYTES) : file;
  const textContent = (await boundedSlice.text()).slice(0, MAX_TEXT_ATTACHMENT_CHARS);
  return {
    id,
    kind: 'file',
    name: file.name,
    mimeType: file.type || 'text/plain',
    size: file.size,
    textContent,
  };
}

export const App: React.FC = () => {
  const previewLogin =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview-login') === '1';

  const [authGate, setAuthGate] = useState<'checking' | 'authenticated' | 'login'>(() =>
    previewLogin ? 'login' : 'checking'
  );
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(!previewLogin);

  const checkAuth = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const res = await fetch('/api/auth/status');
      const data = (await res.json()) as AuthStatusResponse;
      setAuthStatus(data);
      if (previewLogin) {
        setAuthGate('login');
      } else if (data.authenticated) {
        setAuthGate('authenticated');
      } else {
        setAuthGate('login');
      }
    } catch {
      // If local backend is temporarily unreachable, show login/re-check screen cleanly
      setAuthGate((curr) => (curr === 'checking' ? 'login' : curr));
    } finally {
      setCheckingAuth(false);
    }
  }, [previewLogin]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const { appearance, hydrateAppearance, updateAppearance, appearanceError } = useAppearance();
  const { gitPrefs, hydrateGitPrefs, updateGitPrefs } = useGitPreferences();
  const {
    layout: panelLayout,
    resizingAxis,
    setResizingAxis,
    setPanelValue,
    resetPanelValue,
  } = usePanelLayout();
  const [queuedPolicy, setQueuedPolicy] = useState<QueuedMessagePolicy>('next-invocation');
  const [gitRefreshSignal, setGitRefreshSignal] = useState(0);
  const bumpGitRefresh = useCallback(() => setGitRefreshSignal((n) => n + 1), []);
  const { language, theme, fontMode, textFont, codeFont, fontSize, textColor, textOpacity, conversationWidth, crtEnabled, fxLevel } = appearance;
  const [bootSignal, setBootSignal] = useState(0);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const languageRef = useRef(language);
  languageRef.current = language;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [hideLaunchFolder, setHideLaunchFolder] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1160 ? 'scope' : null
  );
  const leftRailMotion = useSidebarMotion(!sidebarCollapsed, fxLevel === 'off', 310, 250);
  const rightRailMotion = useSidebarMotion(inspectorTab !== null, fxLevel === 'off', 310, 250);
  const lastInspectorTab = useRef<NonNullable<InspectorTab>>('scope');
  const toggleInspector = useCallback(() => {
    setInspectorTab((curr) => {
      if (curr === null) {
        return lastInspectorTab.current === 'swarm' && !hasSwarmRef.current
          ? 'scope'
          : lastInspectorTab.current;
      }
      lastInspectorTab.current = curr;
      return null;
    });
  }, []);
  const hasSwarmRef = useRef(false);
  const [sculptureAdvanceSignal, setSculptureAdvanceSignal] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');
  const [swarmBoardOpen, setSwarmBoardOpen] = useState(false);
  const [swarmBoardFocusSeq, setSwarmBoardFocusSeq] = useState<number | null>(null);

  const openSettingsTo = useCallback((sec: SettingsSection = 'general') => {
    setSettingsSection(sec);
    setSettingsOpen(true);
  }, []);

  // Listen for native macOS Electron menu "Settings… ⌘," and menu-bar Tray actions
  const trayHandlersRef = useRef<{
    newSession: () => void;
    toggleInspector: () => void;
    openSettings: () => void;
  }>({
    newSession: () => {},
    toggleInspector: () => {},
    openSettings: () => {},
  });

  useEffect(() => {
    const unsubSettings = window.agyDesktop?.onOpenSettings?.(() => trayHandlersRef.current.openSettings());
    const unsubTray = window.agyDesktop?.onTrayAction?.((action: TrayAction) => {
      switch (action) {
        case 'new-session':
          trayHandlersRef.current.newSession();
          break;
        case 'command-palette':
          setPaletteOpen(true);
          break;
        case 'toggle-left-sidebar':
          setSidebarCollapsed((v) => !v);
          break;
        case 'toggle-right-sidebar':
          trayHandlersRef.current.toggleInspector();
          break;
        case 'inspector:scope':
          setInspectorTab('scope');
          break;
        case 'inspector:diff':
          setInspectorTab('diff');
          break;
        case 'inspector:context':
          setInspectorTab('context');
          break;
        case 'inspector:usage':
          setInspectorTab('usage');
          break;
        case 'inspector:shortcuts':
          setInspectorTab('shortcuts');
          break;
        case 'open-settings':
          trayHandlersRef.current.openSettings();
          break;
      }
    });
    return () => {
      if (unsubSettings) unsubSettings();
      if (unsubTray) unsubTray();
    };
  }, []);
  const [globalExpanded, setGlobalExpanded] = useState<boolean | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [selectedCommands, setSelectedCommands] = useState<SlashCommandItem[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [quotes, setQuotes] = useState<QuoteItem[]>([]);
  const [focusQuoteId, setFocusQuoteId] = useState<string | null>(null);
  const [promptHistory, setPromptHistory] = useState<string[]>([]);

  const handleAddCommand = useCallback((cmd: SlashCommandItem) => {
    const normalized: SlashCommandItem = { ...cmd, kind: classifySlashCommand(cmd) };
    setSelectedCommands((prev) =>
      prev.some((item) => item.name.toLowerCase() === normalized.name.toLowerCase())
        ? prev
        : [...prev, normalized],
    );
  }, []);

  const handleRemoveCommand = useCallback((name: string) => {
    const lower = name.toLowerCase();
    setSelectedCommands((prev) => prev.filter((item) => item.name.toLowerCase() !== lower));
  }, []);

  const handleAddQuote = useCallback((text: string, source?: 'assistant' | 'user') => {
    const clean = text.trim();
    if (!clean) return;
    const item = createQuoteItem(clean, source);
    setQuotes((prev) => [...prev, item]);
    setFocusQuoteId(item.id);
  }, []);

  const handleUpdateQuoteComment = useCallback((id: string, comment: string) => {
    setQuotes((prev) => prev.map((q) => (q.id === id ? { ...q, comment } : q)));
  }, []);

  const handleRemoveQuote = useCallback((id: string) => {
    setQuotes((prev) => prev.filter((q) => q.id !== id));
    setFocusQuoteId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearQuotes = useCallback(() => {
    setQuotes([]);
    setFocusQuoteId(null);
  }, []);

  useEffect(() => {
    const unsubQuote = window.agyDesktop?.onQuoteText?.((text, source) => {
      handleAddQuote(text, source);
    });
    return () => {
      if (unsubQuote) unsubQuote();
    };
  }, [handleAddQuote]);
  const [modeSweepKey, setModeSweepKey] = useState(0);
  const windowFocused = useWindowFocused();
  const [workspaces, setWorkspaces] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('agy.workspaces');
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
      }
    } catch {
      /* ignore */
    }
    return [];
  });
  const [sessionOrder, setSessionOrder] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('agy.sessionOrder.v1');
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
      }
    } catch {
      /* ignore */
    }
    return [];
  });
  const sessionOrderDirtyRef = useRef(false);
  const workspacesDirtyRef = useRef(false);

  const [pinsRestored, setPinsRestored] = useState(false);
  const acp = useAcpClient(authGate === 'authenticated', pinsRestored ? workspaces : null, {
    captureDiff: gitPrefs.enabled && gitPrefs.showPromptDiff,
    showPromptDiff: gitPrefs.showPromptDiff,
    includeUntracked: gitPrefs.includeUntracked,
    onTurnFinished: bumpGitRefresh,
  });
  hasSwarmRef.current = Boolean(acp.swarm);
  const gitBadge = useGitBadge(
    acp.cwd,
    gitPrefs.enabled && gitPrefs.showStatusBarBranch,
    gitPrefs.includeUntracked,
    gitRefreshSignal
  );
  trayHandlersRef.current = {
    newSession: () => acp.createNewSession(),
    toggleInspector,
    openSettings: () => openSettingsTo('general'),
  };
  const tokenRate = useTokenRate(acp.entries, acp.isStreaming, acp.sessionId);

  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [lightboxImage, setLightboxImage] = useState<Picture | null>(null);
  const previewChatImage = useCallback((thumbnail: HTMLImageElement) => {
    setLightboxImage({ url: thumbnail.src, name: thumbnail.alt, thumbnail });
  }, []);
  useEffect(() => setLightboxImage(null), [acp.sessionId]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    document.documentElement.setAttribute('data-locale', language);
    window.agyDesktop?.setLocale?.(language);
  }, [language]);

  // Restore durable GUI state without delaying the first render.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/agy/settings')
      .then((r) => r.json())
      .then((data: { ok?: boolean; settings?: { workspaces?: string[]; sessionOrder?: string[]; appearance?: unknown; git?: unknown; queuedMessages?: QueuedMessagePolicy } }) => {
        if (cancelled || !data.ok || !data.settings) return;
        hydrateAppearance(data.settings.appearance);
        hydrateGitPrefs(data.settings.git);
        if (data.settings.queuedMessages === 'send-immediately' || data.settings.queuedMessages === 'next-invocation') {
          setQueuedPolicy(data.settings.queuedMessages);
        }
        if (Array.isArray(data.settings.sessionOrder) && !sessionOrderDirtyRef.current) {
          const diskOrder = data.settings.sessionOrder.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
          if (diskOrder.length > 0) {
            setSessionOrder(diskOrder);
            try {
              window.localStorage.setItem('agy.sessionOrder.v1', JSON.stringify(diskOrder));
            } catch {
              /* ignore */
            }
          }
        }
        if (!Array.isArray(data.settings.workspaces) || workspacesDirtyRef.current) return;
        const fromDisk = data.settings.workspaces.filter((p) => typeof p === 'string' && p.trim());
        if (!fromDisk.length) return;
        setWorkspaces((prev) => {
          if (workspacesDirtyRef.current) return prev;
          const merged = [...prev];
          for (const ws of fromDisk) {
            const norm = normalizeWorkspacePath(ws);
            if (!merged.some((m) => normalizeWorkspacePath(m) === norm)) {
              merged.push(norm);
            }
          }
          return merged;
        });
      })
      .catch(() => {
        /* ignore offline */
      })
      .finally(() => {
        if (!cancelled) setPinsRestored(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hydrateAppearance, hydrateGitPrefs]);

  // The launch folder and an active history chat are visible even when not pinned.
  // Only saved pins should cause a background load.
  const displayedWorkspaces = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (p?: string) => {
      if (!p) return;
      const clean = normalizeWorkspacePath(p);
      if (!clean || seen.has(clean)) return;
      if (isStandaloneWorkspacePath(clean, acp.standaloneRoot)) return;
      seen.add(clean);
      out.push(clean);
    };
    for (const ws of workspaces) add(ws);
    if (!hideLaunchFolder) add(acp.defaultCwd);
    add(acp.cwd);
    return out;
  }, [workspaces, acp.cwd, acp.defaultCwd, acp.standaloneRoot, hideLaunchFolder]);

  const persistWorkspaces = useCallback((next: string[]) => {
    workspacesDirtyRef.current = true;
    setWorkspaces(next);
    try {
      window.localStorage.setItem('agy.workspaces', JSON.stringify(next));
    } catch {
      /* ignore */
    }
    void fetch('/api/agy/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaces: next }),
    }).catch(() => {
      /* ignore */
    });
  }, []);

  const persistSessionOrder = useCallback((next: string[]) => {
    sessionOrderDirtyRef.current = true;
    setSessionOrder(next);
    try {
      window.localStorage.setItem('agy.sessionOrder.v1', JSON.stringify(next));
    } catch {
      /* ignore */
    }
    void fetch('/api/agy/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionOrder: next }),
    }).catch(() => {
      /* ignore */
    });
  }, []);

  const handleReorderWorkspaces = useCallback(
    (draggedPath: string, targetPath: string, position: DropPosition) => {
      const normalizedDisplayed = displayedWorkspaces.map((w) => normalizeWorkspacePath(w));
      const next = reorderById(
        normalizedDisplayed,
        normalizeWorkspacePath(draggedPath),
        normalizeWorkspacePath(targetPath),
        position
      );
      if (next.length === normalizedDisplayed.length && next.every((w, i) => w === normalizedDisplayed[i])) {
        return;
      }
      persistWorkspaces(next);
    },
    [displayedWorkspaces, persistWorkspaces]
  );

  const handleReorderSessions = useCallback(
    (bucketOrderedIds: string[], draggedId: string, targetId: string, position: DropPosition) => {
      const next = mergeSessionOrder(sessionOrder, bucketOrderedIds, draggedId, targetId, position);
      if (next.length === sessionOrder.length && next.every((id, i) => id === sessionOrder[i])) {
        return;
      }
      persistSessionOrder(next);
    },
    [sessionOrder, persistSessionOrder]
  );

  const { selectWorkspace } = acp;
  const handleSelectWorkspace = useCallback((cwd: string) => {
    selectWorkspace(cwd);
  }, [selectWorkspace]);

  const addAndActivateWorkspace = useCallback(
    (resolvedPath: string) => {
      const clean = normalizeWorkspacePath(resolvedPath);
      if (!clean) return;
      const next = displayedWorkspaces.some((w) => normalizeWorkspacePath(w) === clean)
        ? displayedWorkspaces
        : [...displayedWorkspaces, clean];
      persistWorkspaces(next);
      handleSelectWorkspace(clean);
    },
    [displayedWorkspaces, handleSelectWorkspace, persistWorkspaces]
  );

  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty('--font-mono', buildTextFontStack(textFont));
    style.setProperty('--font-code', buildCodeFontStack(codeFont));
    style.setProperty('--font-size-base', String(fontSize) + 'px');
  }, [textFont, codeFont, fontSize]);

  const effectiveTextColor = useMemo(
    () => resolveTextColorForTheme(textColor, theme),
    [textColor, theme]
  );

  useEffect(() => {
    const { style } = document.documentElement;
    if (effectiveTextColor) style.setProperty('--custom-text-color', effectiveTextColor);
    else style.removeProperty('--custom-text-color');
    style.setProperty('--custom-text-opacity', `${textOpacity}%`);
  }, [effectiveTextColor, textOpacity]);

  const { interfaceOpacity, backdropBlur } = appearance;
  useEffect(() => {
    if (!window.agyDesktop?.setWindowAppearance) return;
    const root = document.documentElement;
    root.toggleAttribute('data-window-translucent', interfaceOpacity < 100);
    root.style.setProperty('--window-surface-opacity', String(windowLayers(interfaceOpacity, backdropBlur).surfaceOpacity));
    window.agyDesktop.setWindowAppearance(interfaceOpacity, backdropBlur);
  }, [interfaceOpacity, backdropBlur]);

  const currentMode =
    acp.configOptions.find((c) => c.id === 'mode')?.currentValue || 'unknown';

  const selectTheme = useCallback(
    (next: ThemeId) => {
      if (next === themeRef.current) return;
      updateAppearance({ theme: next });
    },
    [updateAppearance]
  );

  const selectLanguage = useCallback(
    (next: Locale) => {
      if (next === languageRef.current) return;
      updateAppearance({ language: next });
    },
    [updateAppearance]
  );

  const toggleLanguage = useCallback(() => {
    updateAppearance({ language: languageRef.current === 'zh' ? 'en' : 'zh' });
  }, [updateAppearance]);

  const cycleTheme = useCallback(() => {
    const next = THEMES[(THEMES.indexOf(themeRef.current) + 1) % THEMES.length];
    selectTheme(next);
  }, [selectTheme]);

  const selectFxLevel = useCallback((next: FxLevel) => updateAppearance({ fxLevel: next }), [updateAppearance]);
  const selectConversationWidth = useCallback((next: ConversationWidth) => {
    updateAppearance({ conversationWidth: next });
  }, [updateAppearance]);
  const cycleFx = useCallback(() => {
    selectFxLevel(FX_LEVELS[(FX_LEVELS.indexOf(fxLevel) + 1) % FX_LEVELS.length]);
  }, [fxLevel, selectFxLevel]);

  const replayBoot = useCallback(() => setBootSignal((n) => n + 1), []);
  const toggleFontMode = useCallback(() => {
    updateAppearance({ fontMode: fontMode === 'tui-mono' ? 'hybrid-prose' : 'tui-mono' });
  }, [fontMode, updateAppearance]);
  const setCrtEnabled = useCallback((next: boolean) => updateAppearance({ crtEnabled: next }), [updateAppearance]);
  const toggleCrt = useCallback(() => setCrtEnabled(!crtEnabled), [crtEnabled, setCrtEnabled]);

  const cycleSculpture = useCallback(() => {
    setSculptureAdvanceSignal((n) => n + 1);
    setInspectorTab('scope');
  }, []);

  const {
    configOptions: acpConfigOptions,
    setConfigOption: acpSetConfigOption,
    createNewSession: acpCreateNewSession,
    forkSession: acpForkSession,
    reportSystemError: acpReportSystemError,
    swarm: acpSwarm,
    wsConnected: acpWsConnected,
    switchingSession: acpSwitchingSession,
    acpReady: acpIsReady,
    sessionId: acpSessionId,
    isStreaming: acpIsStreaming,
    enqueuePrompt: acpEnqueuePrompt,
    sendPrompt: acpSendPrompt,
    removeQueuedPrompt: acpRemoveQueuedPrompt,
    popLastQueuedPrompt: acpPopLastQueuedPrompt,
    selectSession: acpSelectSession,
    cwd: acpCwd,
  } = acp;

  const cycleExecutionMode = useCallback(() => {
    const modeOpt = acpConfigOptions.find((c) => c.id === 'mode');
    const available = modeOpt?.options.map((o) => o.value) || MODE_ORDER;
    if (!available.length) return;
    const idx = available.indexOf(currentMode);
    const next = available[(idx + 1) % available.length];
    acpSetConfigOption('mode', next);
    setModeSweepKey((k) => k + 1);
  }, [acpConfigOptions, acpSetConfigOption, currentMode]);

  const handleSetConfig = useCallback(
    (configId: string, value: string) => {
      acpSetConfigOption(configId, value);
      if (configId === 'mode') setModeSweepKey((k) => k + 1);
    },
    [acpSetConfigOption]
  );

  const toggleAllFolds = useCallback(() => {
    setGlobalExpanded((curr) => (curr === true ? false : true));
  }, []);

  const handlePickFolder = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace/pick-folder', { method: 'POST' });
      const data = (await res.json()) as { path?: string | null };
      if (data.path) {
        addAndActivateWorkspace(data.path);
      }
    } catch {
      // cancelled
    }
  }, [addAndActivateWorkspace]);

  const handleAddWorkspaceByPath = useCallback(
    async (rawPath: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/workspace/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: rawPath }),
        });
        const data = (await res.json()) as { ok?: boolean; path?: string; error?: string };
        if (!res.ok || !data.ok || !data.path) {
          return { ok: false, error: data.error || 'Directory not found' };
        }
        addAndActivateWorkspace(data.path);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Validation failed' };
      }
    },
    [addAndActivateWorkspace]
  );

  const handleRemoveWorkspace = useCallback(
    (workspacePath: string) => {
      const target = normalizeWorkspacePath(workspacePath);
      const next = displayedWorkspaces.filter((w) => normalizeWorkspacePath(w) !== target);
      if (next.length === 0) return;
      if (target === normalizeWorkspacePath(acp.defaultCwd)) setHideLaunchFolder(true);
      persistWorkspaces(next);
      if (normalizeWorkspacePath(acp.cwd) === target) {
        handleSelectWorkspace(next[0]);
      }
    },
    [acp.cwd, acp.defaultCwd, displayedWorkspaces, handleSelectWorkspace, persistWorkspaces]
  );

  const handleAddFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const settled = await Promise.allSettled(list.map(fileToAttachment));
    const converted: AttachmentItem[] = [];
    let failedCount = 0;
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        converted.push(outcome.value);
      } else {
        failedCount += 1;
      }
    }
    if (converted.length > 0) {
      setAttachments((prev) => [...prev, ...converted]);
      textareaRef.current?.focus();
    }
    if (failedCount > 0) {
      acpReportSystemError(
        failedCount === 1
          ? 'Could not read 1 dropped item (folders cannot be attached directly).'
          : `Could not read ${failedCount} dropped items (folders cannot be attached directly).`
      );
    }
  }, [acpReportSystemError]);

  const handleAttachWorkspaceFile = useCallback(async (file: WorkspaceFileEntry) => {
    try {
      let attachment: AttachmentItem;
      if (imageFile.test(file.name)) {
        const res = await fetch(workspaceImageUrl(file.path, acp.cwd));
        if (!res.ok) throw new Error('Could not attach this workspace image.');
        const blob = await res.blob();
        attachment = { ...await fileToAttachment(new File([blob], file.relativePath, { type: blob.type })), path: file.path };
      } else {
        const res = await fetch('/api/workspace/read', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: file.path }),
        });
        if (!res.ok) return;
        const data = await res.json() as { path: string; content: string; size: number };
        attachment = { id: `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'file', name: file.relativePath, path: data.path, mimeType: 'text/plain',
          size: data.size, textContent: data.content };
      }
      setAttachments(prev => prev.some(a => a.path === attachment.path) ? prev : [...prev, attachment]);
    } catch (error) {
      acp.reportSystemError(error instanceof Error ? error.message : 'Could not attach this file.');
    }
  }, [acp.cwd, acp.reportSystemError]);

  const executeLocalCommand = useCallback(
    (name: string, rawArg?: string): boolean => {
      const arg = (rawArg || '').trim();
      const argLower = arg.toLowerCase();

      const matchOption = (configId: string, query: string) => {
        const opt = acpConfigOptions.find((c) => c.id === configId);
        if (!opt || !query) return null;
        return (
          opt.options.find(
            (o) => o.value.toLowerCase() === query || o.name.toLowerCase() === query
          ) ||
          opt.options.find(
            (o) =>
              o.value.toLowerCase().includes(query) || o.name.toLowerCase().includes(query)
          ) ||
          null
        );
      };

      switch (name.toLowerCase()) {
        case 'model':
        case 'models': {
          if (argLower) {
            const matched = matchOption('model', argLower);
            if (matched) {
              handleSetConfig('model', matched.value);
              return true;
            }
          }
          openSettingsTo('general');
          return true;
        }
        case 'effort':
        case 'thinking': {
          if (argLower) {
            const alias = argLower === 'med' ? 'medium' : argLower === 'max' ? 'xhigh' : argLower;
            const matched = matchOption('thought_level', alias);
            if (matched) {
              handleSetConfig('thought_level', matched.value);
              return true;
            }
          }
          openSettingsTo('general');
          return true;
        }
        case 'mode': {
          if (!argLower) {
            cycleExecutionMode();
            return true;
          }
          const available = acpConfigOptions.find((c) => c.id === 'mode')?.options.map((o) => o.value) ?? MODE_ORDER;
          const matched = available.find((value) => value.toLowerCase() === argLower);
          if (matched) handleSetConfig('mode', matched);
          else acpReportSystemError(`Unknown mode "${arg}". Valid modes: ${available.join(', ')}.`);
          return true;
        }
        case 'new':
        case 'clear':
          acpCreateNewSession();
          return true;
        case 'resume':
        case 'switch':
        case 'conversation':
        case 'sessions':
          setSidebarCollapsed(false);
          setPaletteOpen(true);
          return true;
        case 'fork':
          acpForkSession();
          return true;
        case 'git':
        case 'diff':
          if (gitPrefs.enabled) {
            setInspectorTab('diff');
          } else {
            openSettingsTo('git');
          }
          return true;
        case 'context':
          setInspectorTab('context');
          return true;
        case 'usage':
          setInspectorTab('usage');
          return true;
        case 'scope':
          setInspectorTab('scope');
          return true;
        case 'art':
          cycleSculpture();
          return true;
        case 'help':
        case 'shortcuts':
          setInspectorTab('shortcuts');
          return true;
        case 'settings':
        case 'config':
          openSettingsTo('general');
          return true;
        case 'security':
        case 'sandbox':
          openSettingsTo('security');
          return true;
        case 'permissions':
          openSettingsTo('permissions');
          return true;
        case 'appearance':
        case 'fonts':
          openSettingsTo('appearance');
          return true;
        case 'status':
        case 'version':
        case 'about':
          openSettingsTo('system');
          return true;
        case 'workspace':
        case 'add-workspace':
        case 'cd':
          if (arg) {
            void handleAddWorkspaceByPath(arg);
          } else {
            void handlePickFolder();
          }
          return true;
        case 'theme': {
          if (argLower) {
            const map: Record<string, ThemeId> = {
              amber: 'obsidian-amber',
              'obsidian-amber': 'obsidian-amber',
              obsidian: 'obsidian-amber',
              paper: 'chalkboard-light',
              light: 'chalkboard-light',
              'chalkboard-light': 'chalkboard-light',
              arasaka: 'arasaka',
              red: 'arasaka',
              black: 'arasaka',
              monolith: 'arasaka',
            };
            const picked = map[argLower];
            if (picked) {
              selectTheme(picked);
              return true;
            }
          }
          cycleTheme();
          return true;
        }
        case 'lang':
        case 'language': {
          if (argLower === 'zh' || argLower === 'zh-cn' || argLower === 'cn' || argLower === 'chinese' || arg === '中文') {
            selectLanguage('zh');
            return true;
          }
          if (argLower === 'en' || argLower === 'en-us' || argLower === 'english' || arg === '英文') {
            selectLanguage('en');
            return true;
          }
          toggleLanguage();
          return true;
        }
        case 'width': {
          const widthMap: Record<string, ConversationWidth> = {
            compact: 'compact',
            '84ch': 'compact',
            standard: 'standard',
            '108ch': 'standard',
            wide: 'wide',
            '140ch': 'wide',
            full: 'full',
            '100%': 'full',
          };
          if (argLower && widthMap[argLower]) {
            selectConversationWidth(widthMap[argLower]);
            return true;
          }
          openSettingsTo('appearance');
          return true;
        }
        case 'crt':
          if (argLower === 'on') setCrtEnabled(true);
          else if (argLower === 'off') setCrtEnabled(false);
          else toggleCrt();
          return true;
        case 'fx':
          if (argLower === 'full' || argLower === 'calm' || argLower === 'off') {
            selectFxLevel(argLower);
          } else {
            cycleFx();
          }
          return true;
        case 'boot':
          replayBoot();
          return true;
        case 'font':
          toggleFontMode();
          return true;
        case 'swarm': {
          if (argLower === 'board') {
            if (acpSwarm) {
              setSwarmBoardFocusSeq(null);
              setSwarmBoardOpen(true);
            } else {
              acpReportSystemError('No active swarm in this session. Start one with /swarm <goal>.');
            }
            return true;
          }
          if (argLower === 'panel') {
            if (acpSwarm) {
              setInspectorTab('swarm');
            } else {
              acpReportSystemError('No active swarm in this session. Start one with /swarm <goal>.');
            }
            return true;
          }
          return false;
        }
        default:
          return false;
      }
    },
    [
      acpConfigOptions,
      acpCreateNewSession,
      acpForkSession,
      acpReportSystemError,
      acpSwarm,
      cycleExecutionMode,
      cycleFx,
      cycleSculpture,
      cycleTheme,
      gitPrefs.enabled,
      handleAddWorkspaceByPath,
      handlePickFolder,
      handleSetConfig,
      openSettingsTo,
      replayBoot,
      selectConversationWidth,
      selectFxLevel,
      selectLanguage,
      selectTheme,
      toggleCrt,
      toggleFontMode,
      toggleLanguage,
    ]
  );

  const handleUpdateQueuedPolicy = useCallback((next: QueuedMessagePolicy) => {
    setQueuedPolicy(next);
    fetch('/api/agy/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queuedMessages: next }),
    }).catch(() => {
      /* ignore offline */
    });
  }, []);

  const toggleQueuedPolicy = useCallback(() => {
    handleUpdateQueuedPolicy(queuedPolicy === 'send-immediately' ? 'next-invocation' : 'send-immediately');
  }, [handleUpdateQueuedPolicy, queuedPolicy]);

  const handleSubmit = useCallback(
    (overrideText?: string, overrideAttachments?: AttachmentItem[]): boolean => {
      if (!acpWsConnected || acpSwitchingSession || !acpIsReady || !acpSessionId) return false;
      const isOverride = overrideText !== undefined || overrideAttachments !== undefined;
      const commandPrefix = isOverride ? '' : selectedCommands.map((c) => `/${c.name}`).join(' ');
      const bodyText = isOverride ? (overrideText ?? '').trim() : inputValue.trim();
      const text = isOverride
        ? bodyText
        : quotes.length > 0
          ? [commandPrefix, formatPromptWithQuotes(quotes, bodyText)].filter(Boolean).join('\n\n')
          : [commandPrefix, bodyText].filter(Boolean).join(' ');
      const sendAtts = isOverride ? (overrideAttachments ?? []) : attachments;
      if (!text && sendAtts.length === 0) return false;

      if (isOverride || (quotes.length === 0 && selectedCommands.length <= 1)) {
        const localMatch = /^\/([a-z-]+)(?:\s+([\s\S]+))?$/i.exec(text);
        if (localMatch && executeLocalCommand(localMatch[1], localMatch[2])) {
          if (!isOverride) {
            setInputValue('');
            setSelectedCommands([]);
          }
          return false;
        }
      }

      const accepted = acpIsStreaming
        ? acpEnqueuePrompt(text, sendAtts, queuedPolicy)
        : acpSendPrompt(text, sendAtts);
      if (!accepted) return false;
      if (text) {
        setPromptHistory((prev) => [...prev.slice(-49), text]);
      }
      if (!isOverride) {
        setInputValue('');
        setSelectedCommands([]);
        setAttachments([]);
        setQuotes([]);
        setFocusQuoteId(null);
      }
      return true;
    },
    [
      acpEnqueuePrompt,
      acpIsReady,
      acpIsStreaming,
      acpSendPrompt,
      acpSessionId,
      acpSwitchingSession,
      acpWsConnected,
      attachments,
      executeLocalCommand,
      inputValue,
      queuedPolicy,
      quotes,
      selectedCommands,
    ]
  );

  const acpCommands = acp.commands;
  const handleEditPrompt = useCallback((text: string, atts?: AttachmentItem[]) => {
    const { extracted, remainder } = extractLeadingSlashCommands(text, acpCommands, { allowEndOfText: true });
    setSelectedCommands(extracted);
    setInputValue(remainder);
    setAttachments(atts ? [...atts] : []);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(remainder.length, remainder.length);
    }, 10);
  }, [acpCommands]);

  const handleEditQueuedPrompt = useCallback((itemId: string) => {
    const removed = acpRemoveQueuedPrompt(itemId);
    if (!removed) return;
    handleEditPrompt(removed.text, removed.attachments);
  }, [acpRemoveQueuedPrompt, handleEditPrompt]);

  const handlePopLastQueuedPrompt = useCallback((): boolean => {
    const popped = acpPopLastQueuedPrompt();
    if (!popped) return false;
    handleEditPrompt(popped.text, popped.attachments);
    return true;
  }, [acpPopLastQueuedPrompt, handleEditPrompt]);

  const handleResendPrompt = useCallback(
    (text: string, atts?: AttachmentItem[]) => {
      if (acpIsStreaming) return;
      handleSubmit(text, atts ?? []);
    },
    [acpIsStreaming, handleSubmit]
  );

  const mergedPromptHistory = useMemo(() => {
    const fromEntries = acp.entries
      .filter((e): e is Extract<typeof e, { kind: 'user' }> => e.kind === 'user' && Boolean(e.text.trim()))
      .map((e) => e.text.trim());
    const combined = [...fromEntries, ...promptHistory];
    const deduped: string[] = [];
    for (const item of combined) {
      if (deduped[deduped.length - 1] !== item) {
        deduped.push(item);
      }
    }
    return deduped.slice(-50);
  }, [acp.entries, promptHistory]);

  const openSwarmBoard = useCallback((focusSeq?: number) => {
    if (!acpSwarm) return;
    setSwarmBoardFocusSeq(focusSeq ?? null);
    setSwarmBoardOpen(true);
  }, [acpSwarm]);

  const handleOpenSwarmMember = useCallback((member: SwarmMemberInfo) => {
    if (!member.conversationId) return;
    setSwarmBoardOpen(false);
    acpSelectSession({
      sessionId: member.conversationId,
      cwd: acpCwd,
      title: `@${member.name}`,
      updatedAt: new Date().toISOString(),
    });
  }, [acpCwd, acpSelectSession]);

  useEffect(() => {
    if (!acpSwarm) {
      if (lastInspectorTab.current === 'swarm') {
        lastInspectorTab.current = 'scope';
      }
      if (!acpSwitchingSession) {
        setSwarmBoardOpen(false);
        setSwarmBoardFocusSeq(null);
        setInspectorTab((curr) => (curr === 'swarm' ? 'scope' : curr));
      }
    }
  }, [acpSwarm, acpSwitchingSession]);

  const keyDownHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyDownHandlerRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (lightboxImage?.thumbnail && !settingsOpen && !paletteOpen && !swarmBoardOpen &&
        !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const next = adjacentChatImage(lightboxImage.thumbnail, e.key === 'ArrowLeft' ? -1 : 1);
      if (next) previewChatImage(next);
      return;
    }
    if (e.metaKey && e.key === ',') {
      e.preventDefault();
      setSettingsOpen((v) => !v);
      return;
    }
    if (e.metaKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setPaletteOpen((v) => !v);
      return;
    }
    if (e.metaKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      setSidebarCollapsed((v) => !v);
      return;
    }
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      toggleAllFolds();
      return;
    }
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      setInspectorTab((curr) => (curr === 'diff' ? 'scope' : 'diff'));
      return;
    }
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      textareaRef.current?.focus();
      return;
    }
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')) {
      e.preventDefault();
      toggleQueuedPolicy();
      return;
    }
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) {
      if (acpSwarm) {
        e.preventDefault();
        setSwarmBoardFocusSeq(null);
        setSwarmBoardOpen((v) => !v);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (lightboxImage) {
        setLightboxImage(null);
      } else if (swarmBoardOpen) {
        setSwarmBoardOpen(false);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      } else if (paletteOpen) {
        setPaletteOpen(false);
      } else if (acpIsStreaming) {
        acp.cancelTurn();
      } else if (inspectorTab && inspectorTab !== 'scope') {
        setInspectorTab('scope');
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keyDownHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      void handleAddFiles(e.dataTransfer.files);
    }
  };

  const isDesktopMac =
    typeof window !== 'undefined' &&
    Boolean(window.agyDesktop?.isDesktop && window.agyDesktop?.platform === 'darwin');

  const handleLoginSuccess = useCallback(() => {
    setAuthGate('authenticated');
  }, []);

  const getSidebarWidth = useCallback(
    () => document.getElementById('sessions-sidebar')?.getBoundingClientRect().width ?? PANEL_LIMITS.sidebar.default,
    []
  );

  const handleResizeSidebar = useCallback(
    (startSize: number, delta: number) => {
      const inspW =
        inspectorTab !== null
          ? document.getElementById('inspector-sidebar')?.getBoundingClientRect().width ?? PANEL_LIMITS.inspector.default
          : 0;
      const maxW = Math.min(
        PANEL_LIMITS.sidebar.max,
        Math.max(PANEL_LIMITS.sidebar.min, window.innerWidth - PANEL_LIMITS.minMainWidth - inspW)
      );
      setPanelValue('sidebarWidth', clampValue(startSize + delta, PANEL_LIMITS.sidebar.min, maxW));
    },
    [inspectorTab, setPanelValue]
  );

  const getInspectorWidth = useCallback(
    () => document.getElementById('inspector-sidebar')?.getBoundingClientRect().width ?? PANEL_LIMITS.inspector.default,
    []
  );

  const handleResizeInspector = useCallback(
    (startSize: number, delta: number) => {
      const sideW = !sidebarCollapsed
        ? document.getElementById('sessions-sidebar')?.getBoundingClientRect().width ?? PANEL_LIMITS.sidebar.default
        : 0;
      const maxW = Math.min(
        PANEL_LIMITS.inspector.max,
        Math.max(PANEL_LIMITS.inspector.min, window.innerWidth - PANEL_LIMITS.minMainWidth - sideW)
      );
      setPanelValue('inspectorWidth', clampValue(startSize - delta, PANEL_LIMITS.inspector.min, maxW));
    },
    [setPanelValue, sidebarCollapsed]
  );

  return (
    <LocaleProvider locale={language}>
    <div
      className="app-shell"
      data-mode={currentMode}
      data-font-mode={fontMode}
      data-width={conversationWidth}
      data-crt={crtEnabled ? 'on' : 'off'}
      data-fx={fxLevel}
      data-desktop-mac={isDesktopMac ? 'true' : 'false'}
      data-streaming={acp.isStreaming ? 'true' : 'false'}
      data-window-focused={windowFocused ? 'true' : 'false'}
      data-resizing={resizingAxis ? 'true' : undefined}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="crt-overlay" aria-hidden="true" />
      <AmbientFxLayer level={fxLevel} />

      {authGate === 'checking' ? (
        <>
          {isDesktopMac && <div className="desktop-drag-strip" aria-hidden="true" />}
          <div className="login-screen" role="status" aria-label="Checking Antigravity sign-in">
            <div className="login-checking">
              <span className="login-checking-brand">AGY</span>
              <span className="login-checking-sep">·</span>
              <span className="login-checking-text">{language === 'zh' ? '正在验证登录状态…' : 'verifying session…'}</span>
            </div>
          </div>
        </>
      ) : authGate === 'login' ? (
        <>
          {isDesktopMac && <div className="desktop-drag-strip" aria-hidden="true" />}
          <LoginScreen
            status={authStatus}
            checking={checkingAuth}
            previewOnly={previewLogin}
            onAuthenticated={handleLoginSuccess}
            onRecheck={checkAuth}
          />
        </>
      ) : (
        <>
          <TopBar
        theme={theme}
        acpReady={acp.acpReady}
        isStreaming={acp.isStreaming}
        cwd={acp.cwd}
        isStandalone={acp.isStandaloneSession}
        sidebarCollapsed={sidebarCollapsed}
        inspectorOpen={inspectorTab !== null}
        leftMotionEpoch={leftRailMotion.motionEpoch}
        rightMotionEpoch={rightRailMotion.motionEpoch}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onPickFolder={handlePickFolder}
        onToggleInspector={toggleInspector}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className="app-body">
        {theme === 'arasaka' && (
          <ArasakaSpine
            shortcutsActive={inspectorTab === 'shortcuts'}
            onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
            onToggleShortcuts={() =>
              setInspectorTab((curr) => (curr === 'shortcuts' ? 'scope' : 'shortcuts'))
            }
            onOpenSettings={() => openSettingsTo('general')}
          />
        )}
        <Sidebar
          theme={theme}
          runningSessions={acp.runningSessions}
          awaitingApprovalSessions={acp.awaitingApprovalSessions}
          unreadSessions={acp.unreadSessions}
          collapsed={sidebarCollapsed}
          motionPhase={leftRailMotion.phase}
          motionEpoch={leftRailMotion.motionEpoch}
          sessions={acp.sessions}
          sessionOrder={sessionOrder}
          deletingSessions={acp.deletingSessions}
          activeSessionId={acp.sessionId}
          pendingSessionId={acp.pendingSession?.sessionId ?? null}
          activeCwd={acp.cwd}
          pendingCwd={acp.pendingCwd}
          standaloneRoot={acp.standaloneRoot}
          workspaces={displayedWorkspaces}
          onNewSession={acp.createNewSession}
          onNewStandaloneSession={acp.createStandaloneSession}
          onSelectSession={acp.selectSession}
          onRenameSession={acp.renameSession}
          onDeleteSession={acp.deleteSession}
          onReorderWorkspaces={handleReorderWorkspaces}
          onReorderSessions={handleReorderSessions}
          onSelectWorkspace={handleSelectWorkspace}
          onAddWorkspaceViaPicker={handlePickFolder}
          onAddWorkspaceByPath={handleAddWorkspaceByPath}
          onRemoveWorkspace={handleRemoveWorkspace}
          onOpenSettings={() => openSettingsTo('general')}
          width={panelLayout.sidebarWidth}
          standaloneHeight={panelLayout.standaloneHeight}
          onResizeStandalone={(h) => setPanelValue('standaloneHeight', h)}
          onResetStandaloneHeight={() => resetPanelValue('standaloneHeight')}
          onResizingChange={setResizingAxis}
        />

        {!sidebarCollapsed && leftRailMotion.phase === 'open' && (
          <ResizeHandle
            axis="x"
            edge="sidebar"
            label="Resize left sidebar width"
            getStartSize={getSidebarWidth}
            onResize={handleResizeSidebar}
            onReset={() => resetPanelValue('sidebarWidth')}
            onActiveChange={setResizingAxis}
          />
        )}

        <main className="main-workspace">
          {leftRailMotion.sealEpoch > 0 && (
            <div
              key={`seal-l-${leftRailMotion.sealEpoch}`}
              className="pane-dock-seal"
              data-edge="left"
              aria-hidden="true"
            />
          )}
          {rightRailMotion.sealEpoch > 0 && (
            <div
              key={`seal-r-${rightRailMotion.sealEpoch}`}
              className="pane-dock-seal"
              data-edge="right"
              aria-hidden="true"
            />
          )}
          <PaneLock />
          {theme === 'arasaka' && acp.entries.length > 0 && (
            <header className="arasaka-horizon" aria-label="Active session header">
              <div className="arasaka-horizon-hero">
                <span className="arasaka-horizon-kicker">
                  DIRECTIVE STREAM ·{' '}
                  {acp.isStandaloneSession
                    ? 'STANDALONE ISOLATED'
                    : acp.cwd.replace(/^\/Users\/[^/]+/, '~').toUpperCase()}
                </span>
                <span className="arasaka-horizon-title">
                  {acp.sessionTitle || 'Active Directive'}
                </span>
              </div>
              {gitPrefs.enabled && (
                <div className="arasaka-horizon-actions">
                  <button
                    type="button"
                    className="arasaka-git-btn"
                    data-active={inspectorTab === 'diff'}
                    onClick={() => setInspectorTab((curr) => (curr === 'diff' ? 'scope' : 'diff'))}
                    title="Open Git Workbench (Ctrl+R)"
                  >
                    <span>GIT</span>
                    {gitBadge?.isGitRepo && gitBadge.branch ? (
                      <em>
                        {gitBadge.branch}
                        {gitBadge.dirtyCount > 0 ? ` +${gitBadge.dirtyCount}` : ''}
                      </em>
                    ) : (
                      <em>DIFF</em>
                    )}
                  </button>
                  <span className="arasaka-horizon-hint">^R DIFF</span>
                </div>
              )}
            </header>
          )}
          <Transcript
            theme={theme}
            sessionId={acp.sessionId}
            loadingSession={acp.pendingSession && (!acp.pendingSession.isStartup || Boolean(acp.sessionId)) ? acp.pendingSession : null}
            promptShortcutsEnabled={!lightboxImage && !settingsOpen && !paletteOpen && !swarmBoardOpen}
            entries={acp.entries}
            plan={acp.plan}
            isStreaming={acp.isStreaming}
            activeVerb={acp.activeVerb}
            turnStartedAt={acp.turnStartedAt}
            globalExpanded={globalExpanded}
            acpReady={acp.acpReady}
            acpError={acp.acpError}
            agentVersion={acp.agentInfo?.version}
            tierName={acp.tierName}
            cwd={acp.cwd}
            isStandalone={acp.isStandaloneSession}
            configOptions={acp.configOptions}
            commands={acp.commands}
            onRespondPermission={acp.respondPermission}
            onPreviewImage={previewChatImage}
            onPickFolder={handlePickFolder}
            onEditPrompt={handleEditPrompt}
            onResendPrompt={handleResendPrompt}
            showPromptDiff={gitPrefs.showPromptDiff}
            gitEnabled={gitPrefs.enabled}
            autoExpandPromptDiff={gitPrefs.autoExpandPromptDiff}
            onOpenGitPanel={() => setInspectorTab('diff')}
            onGitMutated={bumpGitRefresh}
            onMarkTurnDiffReverted={acp.markTurnDiffReverted}
            onQuoteSelection={handleAddQuote}
          />

          {acp.isStreaming && acp.plan.length > 0 && <PlanTracker key={acp.sessionId} plan={acp.plan} live />}
          {acp.swarm && isSwarmActive(acp.swarm) && (
            <SwarmStatusStrip
              swarm={acp.swarm}
              inspectorTabActive={inspectorTab === 'swarm'}
              onToggleSidePanel={() =>
                setInspectorTab((curr) => (curr === 'swarm' ? 'scope' : 'swarm'))
              }
              onOpenBoard={openSwarmBoard}
            />
          )}
          <InputDock
            theme={theme}
            value={inputValue}
            onChange={setInputValue}
            attachments={attachments}
            onRemoveAttachment={(id) =>
              setAttachments((prev) => prev.filter((a) => a.id !== id))
            }
            quotes={quotes}
            focusQuoteId={focusQuoteId}
            onFocusQuoteHandled={() => setFocusQuoteId(null)}
            onUpdateQuoteComment={handleUpdateQuoteComment}
            onRemoveQuote={handleRemoveQuote}
            onClearQuotes={handleClearQuotes}
            onAddFiles={handleAddFiles}
            onAttachWorkspaceFile={handleAttachWorkspaceFile}
            onPreviewImage={(url, name) => setLightboxImage({ url, name })}
            onSubmit={() => handleSubmit()}
            onCancel={acp.cancelTurn}
            isStreaming={acp.isStreaming}
            submitStatus={acp.submitStatus}
            queuedPrompts={acp.queuedPrompts}
            queuedPolicy={queuedPolicy}
            onToggleQueuedPolicy={toggleQueuedPolicy}
            onSteerQueuedPrompt={acp.steerQueuedPrompt}
            onEditQueuedPrompt={handleEditQueuedPrompt}
            onRemoveQueuedPrompt={acp.removeQueuedPrompt}
            onPopLastQueuedPrompt={handlePopLastQueuedPrompt}
            configOptions={acp.configOptions}
            onSetConfig={handleSetConfig}
            onCycleMode={cycleExecutionMode}
            modeSweepKey={modeSweepKey}
            commands={acp.commands}
            selectedCommands={selectedCommands}
            onAddCommand={handleAddCommand}
            onRemoveCommand={handleRemoveCommand}
            onExecuteLocalCommand={executeLocalCommand}
            usage={acp.usage}
            tokenRate={tokenRate}
            inspectorTab={inspectorTab}
            onSelectInspector={setInspectorTab}
            cwd={acp.cwd}
            textareaRef={textareaRef}
            promptHistory={mergedPromptHistory}
            gitEnabled={gitPrefs.enabled}
            showGitBranch={gitPrefs.showStatusBarBranch}
            gitBadge={gitBadge}
            swarm={acp.swarm}
            composerHeight={panelLayout.composerHeight}
            onResizeComposer={(h) => setPanelValue('composerHeight', h)}
            onResetComposerHeight={() => resetPanelValue('composerHeight')}
            onResizingChange={setResizingAxis}
          />
        </main>

        {inspectorTab !== null && rightRailMotion.phase === 'open' && (
          <ResizeHandle
            axis="x"
            edge="inspector"
            label="Resize right inspector width"
            getStartSize={getInspectorWidth}
            onResize={handleResizeInspector}
            onReset={() => resetPanelValue('inspectorWidth')}
            keyboardSign={-1}
            onActiveChange={setResizingAxis}
          />
        )}

        <InspectorDrawer
          theme={theme}
          activeTab={inspectorTab}
          motionPhase={rightRailMotion.phase}
          motionEpoch={rightRailMotion.motionEpoch}
          onSelectTab={setInspectorTab}
          cwd={acp.cwd}
          activeSessionId={acp.sessionId}
          swarm={acp.swarm}
          onOpenSwarmBoard={openSwarmBoard}
          onOpenSwarmMember={handleOpenSwarmMember}
          usage={acp.usage}
          quotaData={acp.quotaData}
          quotaRefreshing={acp.quotaRefreshing}
          onRefreshQuota={acp.refreshQuota}
          entries={acp.entries}
          isStreaming={acp.isStreaming}
          tokenRate={tokenRate}
          sculptureAdvanceSignal={sculptureAdvanceSignal}
          onRunCompact={() => handleSubmit('/compact')}
          gitEnabled={gitPrefs.enabled}
          gitIncludeUntracked={gitPrefs.includeUntracked}
          gitRefreshSignal={gitRefreshSignal}
          onGitMutated={bumpGitRefresh}
          width={panelLayout.inspectorWidth}
        />
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sessions={acp.sessions}
        onNewSession={() => acp.createNewSession()}
        onForkSession={acp.forkSession}
        onSelectSession={acp.selectSession}
        onPickFolder={handlePickFolder}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onOpenScope={() => setInspectorTab('scope')}
        onCycleSculpture={cycleSculpture}
        onOpenDiff={() => setInspectorTab('diff')}
        onOpenContext={() => setInspectorTab('context')}
        onOpenUsage={() => setInspectorTab('usage')}
        onOpenShortcuts={() => setInspectorTab('shortcuts')}
        hasSwarm={Boolean(acp.swarm)}
        onOpenSwarmBoard={() => openSwarmBoard()}
        onCycleTheme={cycleTheme}
        onToggleLanguage={toggleLanguage}
        onToggleFont={toggleFontMode}
        onToggleCrt={toggleCrt}
        onCycleFx={cycleFx}
        onReplayBoot={replayBoot}
        onOpenSettings={() => openSettingsTo('general')}
        onToggleAllFolds={toggleAllFolds}
      />

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        appearanceError={appearanceError}
        onClose={() => setSettingsOpen(false)}
        cwd={acp.cwd}
        agentVersion={acp.agentInfo?.version}
        tierName={acp.tierName}
        configOptions={acp.configOptions}
        onSetConfig={handleSetConfig}
        theme={theme}
        onSelectTheme={selectTheme}
        language={language}
        onSelectLanguage={selectLanguage}
        fontMode={fontMode}
        onSelectFontMode={(next) => updateAppearance({ fontMode: next })}
        textFont={textFont}
        onSelectTextFont={(next) => updateAppearance({ textFont: next })}
        codeFont={codeFont}
        onSelectCodeFont={(next) => updateAppearance({ codeFont: next })}
        fontSize={fontSize}
        onSelectFontSize={(next) => updateAppearance({ fontSize: next })}
        textColor={textColor}
        textOpacity={textOpacity}
        interfaceOpacity={interfaceOpacity}
        backdropBlur={backdropBlur}
        onChangeAppearance={updateAppearance}
        conversationWidth={conversationWidth}
        onSelectConversationWidth={selectConversationWidth}
        crtEnabled={crtEnabled}
        onSetCrt={setCrtEnabled}
        fxLevel={fxLevel}
        onSelectFxLevel={selectFxLevel}
        onReplayBoot={replayBoot}
        onOpenUsage={() => setInspectorTab('usage')}
        onOpenShortcuts={() => setInspectorTab('shortcuts')}
        gitPrefs={gitPrefs}
        onUpdateGitPrefs={updateGitPrefs}
        onOpenGitPanel={() => setInspectorTab('diff')}
        queuedPolicy={queuedPolicy}
        onChangeQueuedPolicy={setQueuedPolicy}
      />
        </>
      )}

      <BootSequence
        theme={theme}
        cwd={acp.cwd}
        replaySignal={bootSignal}
        enabled={fxLevel !== 'off' && authGate === 'authenticated'}
      />

      <DropOverlay visible={dragActive} />
      <SwarmBoardModal
        open={swarmBoardOpen}
        swarm={acp.swarm}
        activeSessionId={acp.sessionId}
        initialPostSeq={swarmBoardFocusSeq}
        onClose={() => setSwarmBoardOpen(false)}
        onOpenMember={handleOpenSwarmMember}
      />
      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </div>
    </LocaleProvider>
  );
};
