import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePresence } from '../hooks/usePresence';
import { PaneLock, type FxLevel } from './AmbientFx';
import { EffortSlider } from './EffortSlider';
import { DecodeText } from './TerminalWidgets';
import { DEFAULT_APPEARANCE, MIN_INTERFACE_OPACITY, MIN_TEXT_OPACITY, resolveTextColorForTheme } from '../data/appearance';
import type {
  AgySettingsData,
  AppearancePreferences,
  ConfigOption,
  ConversationWidth,
  FontMode,
  GitPreferences,
  QueuedMessagePolicy,
  ThemeId,
} from '../types/acp';

export type SettingsSection = 'general' | 'security' | 'permissions' | 'git' | 'appearance' | 'system';

const SECTIONS: Array<{ id: SettingsSection; num: string; label: string; heading: string }> = [
  { id: 'general', num: '01', label: 'general', heading: 'GENERAL · SESSION & WORKFLOW' },
  { id: 'security', num: '02', label: 'agent & security', heading: 'AGENT & SECURITY POLICY' },
  { id: 'permissions', num: '03', label: 'permissions', heading: 'PERMISSIONS & TRUSTED WORKSPACES' },
  { id: 'git', num: '04', label: 'git', heading: 'GIT · DIFFS & REPOSITORY' },
  { id: 'appearance', num: '05', label: 'appearance', heading: 'APPEARANCE · CRT & MOTION' },
  { id: 'system', num: '06', label: 'system', heading: 'RUNTIME & CONFIGURATION' },
];

const DEFAULT_SETTINGS: AgySettingsData = {
  desktopSecurity: {
    autoExecutionPolicy: 'proceed-in-sandbox',
    terminalSandbox: null,
    nonWorkspaceFileAccessPolicy: 'ask',
    configured: false,
  },
  allowNonWorkspaceAccess: false,
  queuedMessages: 'send-immediately',
  verboseSteps: true,
  notifications: true,
  keepComputerAwake: false,
  autoCheckUpdates: true,
  workspaces: [],
  allowList: [],
  denyList: [],
  trustedWorkspaces: [],
  projectNotes: {},
  plugins: [],
};

const THEME_OPTIONS: Array<{
  id: ThemeId;
  label: string;
  bg: string;
  accent: string;
  secondary: string;
}> = [
  { id: 'obsidian-amber', label: 'amber', bg: '#0c0b09', accent: '#e0a458', secondary: '#70c0ba' },
  { id: 'chalkboard-light', label: 'paper', bg: '#f2efe7', accent: '#b34e2a', secondary: '#3a6c8e' },
  { id: 'arasaka', label: 'arasaka', bg: '#050505', accent: '#c41b2b', secondary: '#d4d4d4' },
];

const WIDTH_OPTIONS: Array<{ id: ConversationWidth; label: string }> = [
  { id: 'compact', label: '84ch' },
  { id: 'standard', label: '108ch' },
  { id: 'wide', label: '140ch' },
  { id: 'full', label: 'full' },
];

const FONT_PRESETS = [
  'Maple Mono Normal',
  'Maple Mono',
  'JetBrains Mono',
  'CommitMono',
  'Hack',
  'SF Mono',
  'Source Code Pro',
];

const FONT_SIZE_OPTIONS = [12, 13, 14, 15];

interface SettingsModalProps {
  open: boolean;
  appearanceError?: string;
  initialSection?: SettingsSection;
  onClose: () => void;
  cwd: string;
  agentVersion?: string;
  tierName?: string;
  configOptions: ConfigOption[];
  onSetConfig: (configId: string, value: string) => void;
  theme: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
  fontMode: FontMode;
  onSelectFontMode: (mode: FontMode) => void;
  textFont: string;
  onSelectTextFont: (font: string) => void;
  codeFont: string;
  onSelectCodeFont: (font: string) => void;
  fontSize: number;
  onSelectFontSize: (size: number) => void;
  textColor: AppearancePreferences['textColor'];
  textOpacity: number;
  interfaceOpacity: number;
  backdropBlur: number;
  onChangeAppearance: (patch: Partial<Pick<AppearancePreferences, 'textColor' | 'textOpacity' | 'interfaceOpacity' | 'backdropBlur'>>) => void;
  conversationWidth: ConversationWidth;
  onSelectConversationWidth: (width: ConversationWidth) => void;
  crtEnabled: boolean;
  onSetCrt: (enabled: boolean) => void;
  fxLevel: FxLevel;
  onSelectFxLevel: (level: FxLevel) => void;
  onReplayBoot: () => void;
  onOpenUsage: () => void;
  onOpenShortcuts: () => void;
  gitPrefs: GitPreferences;
  onUpdateGitPrefs: (patch: Partial<GitPreferences>) => void;
  onOpenGitPanel: () => void;
  queuedPolicy?: QueuedMessagePolicy;
  onChangeQueuedPolicy?: (policy: QueuedMessagePolicy) => void;
}

function shortHome(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~');
}

function folderLabel(p: string): string {
  const parts = p.replace(/\/+$/, '').split('/').filter(Boolean);
  return parts[parts.length - 1] || p || '~';
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  appearanceError,
  initialSection = 'general',
  onClose,
  cwd,
  agentVersion,
  tierName,
  configOptions,
  onSetConfig,
  theme,
  onSelectTheme,
  fontMode,
  onSelectFontMode,
  textFont,
  onSelectTextFont,
  codeFont,
  onSelectCodeFont,
  fontSize,
  onSelectFontSize,
  textColor,
  textOpacity,
  interfaceOpacity,
  backdropBlur,
  onChangeAppearance,
  conversationWidth,
  onSelectConversationWidth,
  crtEnabled,
  onSetCrt,
  fxLevel,
  onSelectFxLevel,
  onReplayBoot,
  onOpenUsage,
  onOpenShortcuts,
  gitPrefs,
  onUpdateGitPrefs,
  onOpenGitPanel,
  queuedPolicy,
  onChangeQueuedPolicy,
}) => {
  const [section, setSection] = useState<SettingsSection>('general');
  const [sectionTick, setSectionTick] = useState(0);
  const [settings, setSettings] = useState<AgySettingsData>(DEFAULT_SETTINGS);
  const confirmedSettings = useRef(DEFAULT_SETTINGS);
  const saveTail = useRef(Promise.resolve());
  const saveRevision = useRef(0);
  const [settingsError, setSettingsError] = useState('');
  const [loading, setLoading] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const settingsReadyRef = useRef(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savePulse, setSavePulse] = useState(0);

  const [newAllowRule, setNewAllowRule] = useState('');
  const [newDenyRule, setNewDenyRule] = useState('');
  const [customTextFont, setCustomTextFont] = useState('');
  const [customCodeFont, setCustomCodeFont] = useState('');
  const [themeTextColor, setThemeTextColor] = useState('#000000');

  useEffect(() => {
    if (!open) return;
    // Read the active palette after App has applied its data-theme attribute.
    const frame = window.requestAnimationFrame(() => {
      setThemeTextColor(getComputedStyle(document.documentElement).getPropertyValue('--theme-fg-primary').trim());
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, theme]);

  const switchSection = useCallback((next: SettingsSection) => {
    setSection(next);
    setSectionTick((n) => n + 1);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    settingsReadyRef.current = false;
    const revision = saveRevision.current;
    try {
      await saveTail.current;
      const res = await fetch('/api/agy/settings');
      const data = (await res.json()) as { ok?: boolean; settings?: AgySettingsData; error?: string };
      if (revision !== saveRevision.current) return;
      if (!res.ok || !data.ok || !data.settings) throw new Error(data.error || 'Could not load settings.');
      confirmedSettings.current = data.settings;
      setSettings(data.settings);
      setSettingsError('');
      setSettingsLoaded(true);
      settingsReadyRef.current = true;
    } catch (error) {
      if (revision === saveRevision.current) {
        settingsReadyRef.current = false;
        setSettingsError(error instanceof Error ? error.message : 'Could not load settings.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setSection(initialSection);
      setSettingsLoaded(false);
      settingsReadyRef.current = false;
      void loadSettings();
      setSaveState('idle');
      setSectionTick((n) => n + 1);
      window.requestAnimationFrame(() => {
        modalRef.current?.focus({ preventScroll: true });
      });
    } else if (previousFocusRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }
  }, [open, initialSection, loadSettings]);

  // Keyboard navigation: Escape closes, Tab stays trapped, 1–6 switch categories when not editing an input
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || active === modalRef.current || !modalRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || !modalRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < SECTIONS.length && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        switchSection(SECTIONS[idx].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, switchSection]);

  const persistPatch = useCallback(
    async (patch: Partial<AgySettingsData>) => {
      const touchesList =
        'allowList' in patch || 'denyList' in patch || 'trustedWorkspaces' in patch;
      if (touchesList && !settingsReadyRef.current) {
        return;
      }
      const revision = ++saveRevision.current;
      setSettingsError('');
      setSettings((prev) => ({ ...prev, ...patch }));
      setSaveState('saving');
      const save = saveTail.current.then(async () => {
        const res = await fetch('/api/agy/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { ok?: boolean; settings?: AgySettingsData; error?: string };
        if (!res.ok || !data.ok || !data.settings) throw new Error(data.error || 'Could not save settings.');
        confirmedSettings.current = data.settings;
        if (revision === saveRevision.current) {
          setSettings(data.settings);
          setSaveState('saved');
          setSavePulse((n) => n + 1);
        }
      });
      saveTail.current = save.catch((error) => {
        if (revision !== saveRevision.current) return;
        setSettings(confirmedSettings.current);
        setSettingsError(error instanceof Error ? error.message : 'Could not save settings.');
        setSaveState('error');
      });
      await saveTail.current;
    },
    []
  );

  const listControlsDisabled = !settingsLoaded || loading || Boolean(settingsError);

  const addListItem = (
    key: 'allowList' | 'denyList' | 'trustedWorkspaces',
    raw: string,
    clearFn: () => void
  ) => {
    if (!settingsReadyRef.current || listControlsDisabled) return;
    const val = raw.trim();
    if (!val) return;
    const curr = settings[key];
    if (curr.includes(val)) {
      clearFn();
      return;
    }
    void persistPatch({ [key]: [...curr, val] } as Partial<AgySettingsData>);
    clearFn();
  };

  const removeListItem = (key: 'allowList' | 'denyList' | 'trustedWorkspaces', val: string) => {
    if (!settingsReadyRef.current || listControlsDisabled) return;
    void persistPatch({
      [key]: settings[key].filter((item) => item !== val),
    } as Partial<AgySettingsData>);
  };

  const { mounted, phase } = usePresence(open, 140, 180);
  const openCountRef = useRef(0);
  const prevOpenRef = useRef(false);
  if (open && !prevOpenRef.current) openCountRef.current += 1;
  prevOpenRef.current = open;

  if (!mounted) return null;

  const modelOpt = configOptions.find((c) => c.id === 'model');
  const effortOpt = configOptions.find((c) => c.id === 'thought_level');
  const modeOpt = configOptions.find((c) => c.id === 'mode');
  const activeMeta = SECTIONS.find((s) => s.id === section) || SECTIONS[0];
  const isCurrentTrusted = settings.trustedWorkspaces.includes(cwd);

  return (
    <div
      className="settings-backdrop"
      data-presence={phase}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Antigravity Settings"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="settings-modal tty-popup"
        data-presence={phase}
        onClick={(e) => e.stopPropagation()}
      >
        <PaneLock />

        <div className="settings-header">
          <div className="settings-title-group">
            <span className="settings-title">
              <DecodeText text="SETTINGS" trigger={openCountRef.current} />
            </span>
            <span className="settings-mode-note">
              live · official agy acp + settings.json
            </span>
          </div>

          <div className="settings-header-right">
            <span className="settings-save-anchor">
              {savePulse > 0 && <span key={savePulse} className="cytus-ring" />}
              {saveState === 'saving' && <span className="settings-save-pill">saving…</span>}
              {saveState === 'saved' && (
                <span className="settings-save-pill" data-state="ok">
                  saved
                </span>
              )}
              {saveState === 'error' && (
                <span className="settings-save-pill" data-state="err">
                  save failed
                </span>
              )}
            </span>

            <button type="button" className="quiet-link" onClick={onClose}>
              [esc] ×
            </button>
          </div>
        </div>

        <div className="settings-body">
          <nav className="settings-rail" aria-label="Settings categories">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                className="settings-rail-btn"
                data-active={section === s.id}
                onClick={() => switchSection(s.id)}
              >
                <span className="settings-rail-num">{s.num}</span>
                <span>{s.label}</span>
              </button>
            ))}

            <div className="settings-rail-foot">
              <div>keys 1–6 · esc</div>
              <div style={{ color: 'var(--fg-dim)' }}>⌘, toggle</div>
            </div>
          </nav>

          <div className="settings-pane">
            <div className="settings-pane-head">
              <span className="settings-pane-kicker">
                [{activeMeta.num}]{' '}
                <DecodeText text={activeMeta.heading} trigger={sectionTick} />
              </span>
              {loading && <span className="settings-loading-note">syncing…</span>}
            </div>
            {(settingsError || appearanceError) && (
              <div role="alert" className="settings-loading-note" style={{ color: 'var(--ansi-red)' }}>
                {settingsError || appearanceError}
              </div>
            )}

            <div key={`${section}-${sectionTick}`} className="settings-pane-content tty-buffer-redraw">
              {/* 01 GENERAL */}
              {section === 'general' && (
                <div className="settings-group">
                  <div className="settings-group-title">ACTIVE SESSION (AGY ACP)</div>

                  {modelOpt && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Model Selection</div>
                        <div className="settings-row-desc">
                          Active model sent via official session/set_config_option
                        </div>
                      </div>
                      <div className="settings-seg-wrap">
                        {modelOpt.options.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className="settings-seg-btn"
                            data-active={modelOpt.currentValue === opt.value}
                            onClick={() => {
                              onSetConfig('model', opt.value);
                              setSavePulse((n) => n + 1);
                            }}
                          >
                            {opt.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {effortOpt && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Reasoning Effort</div>
                        <div className="settings-row-desc">
                          Slide or click to set thinking budget depth per turn
                        </div>
                      </div>
                      <EffortSlider
                        options={effortOpt.options}
                        value={effortOpt.currentValue}
                        onChange={(val) => {
                          onSetConfig('thought_level', val);
                          setSavePulse((n) => n + 1);
                        }}
                        variant="full"
                      />
                    </div>
                  )}

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    CLI & WORKFLOW
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Queued Messages</div>
                      <div className="settings-row-desc">
                        Delivery strategy for messages typed mid-turn (settings.json)
                      </div>
                    </div>
                    <div className="settings-seg">
                      {(['send-immediately', 'next-invocation'] as QueuedMessagePolicy[]).map(
                        (v) => (
                          <button
                            key={v}
                            type="button"
                            className="settings-seg-btn"
                            data-active={(queuedPolicy ?? settings.queuedMessages) === v}
                            onClick={() => {
                              onChangeQueuedPolicy?.(v);
                              void persistPatch({ queuedMessages: v });
                            }}
                          >
                            {v === 'send-immediately' ? 'immediate' : 'next turn'}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Verbose Steps</div>
                      <div className="settings-row-desc">
                        Detailed reasoning and tool output verbosity (settings.json)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.verboseSteps}
                        onClick={() => void persistPatch({ verboseSteps: true })}
                      >
                        high
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.verboseSteps}
                        onClick={() => void persistPatch({ verboseSteps: false })}
                      >
                        normal
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    APP PREFERENCES
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Completion Notifications</div>
                      <div className="settings-row-desc">
                        Browser alert when a background turn finishes
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.notifications}
                        onClick={() => void persistPatch({ notifications: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.notifications}
                        onClick={() => void persistPatch({ notifications: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Keep Computer Awake</div>
                      <div className="settings-row-desc">
                        Preference note for long-running sessions
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.keepComputerAwake}
                        onClick={() => void persistPatch({ keepComputerAwake: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.keepComputerAwake}
                        onClick={() => void persistPatch({ keepComputerAwake: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Auto-Check Updates</div>
                      <div className="settings-row-desc">
                        Notify when a newer Antigravity CLI release is available
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.autoCheckUpdates}
                        onClick={() => void persistPatch({ autoCheckUpdates: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.autoCheckUpdates}
                        onClick={() => void persistPatch({ autoCheckUpdates: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 02 AGENT & SECURITY */}
              {section === 'security' && (
                <div className="settings-group">
                  <div className="settings-group-title">SESSION EXECUTION MODE (AGY ACP)</div>

                  {modeOpt && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Agent Execution Mode</div>
                        <div className="settings-row-desc">
                          Live ACP approval mode (Shift+Tab cycles in prompt)
                        </div>
                      </div>
                      <div className="settings-seg">
                        {modeOpt.options.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className="settings-seg-btn"
                            data-mode={opt.value}
                            data-active={modeOpt.currentValue === opt.value}
                            onClick={() => {
                              onSetConfig('mode', opt.value);
                              setSavePulse((n) => n + 1);
                            }}
                          >
                            {opt.value}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Non-Workspace File Access</div>
                      <div className="settings-row-desc">
                        Official CLI setting (allowNonWorkspaceAccess in settings.json)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.allowNonWorkspaceAccess}
                        onClick={() => void persistPatch({ allowNonWorkspaceAccess: true })}
                      >
                        allow
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.allowNonWorkspaceAccess}
                        onClick={() => void persistPatch({ allowNonWorkspaceAccess: false })}
                      >
                        ask / restrict
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title-row" style={{ marginTop: 14 }}>
                    <span className="settings-group-title">
                      DESKTOP SANDBOX & HOST POLICIES (READ-ONLY)
                    </span>
                    <span className="settings-override-tag" data-override="false">
                      {settings.desktopSecurity.configured ? 'desktop configuration' : 'unconfigured'}
                    </span>
                  </div>

                  <div className="settings-kv-list">
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">terminal sandbox</span>
                      <span
                        className="settings-kv-v"
                        style={{
                          color: settings.desktopSecurity.terminalSandbox
                            ? 'var(--ansi-green)'
                            : 'var(--ansi-yellow)',
                        }}
                      >
                        {settings.desktopSecurity.terminalSandbox === null
                          ? 'UNKNOWN'
                          : settings.desktopSecurity.terminalSandbox ? 'ENABLED' : 'DISABLED'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">auto-execution</span>
                      <span className="settings-kv-v">
                        {settings.desktopSecurity.configured ? settings.desktopSecurity.autoExecutionPolicy : 'UNKNOWN'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">desktop file policy</span>
                      <span className="settings-kv-v">
                        {settings.desktopSecurity.configured ? settings.desktopSecurity.nonWorkspaceFileAccessPolicy : 'UNKNOWN'}
                      </span>
                    </div>
                    {settings.desktopSecurity.permissionPreset && (
                      <div className="settings-kv-row">
                        <span className="settings-kv-k">permission preset</span>
                        <span className="settings-kv-v">
                          {settings.desktopSecurity.permissionPreset}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="settings-policy-note">
                    Host sandbox & desktop policies are read directly from{' '}
                    <code>~/.gemini/config/config.json</code> and are never bypassed or modified by
                    this browser interface.
                  </div>
                </div>
              )}

              {/* 03 PERMISSIONS */}
              {section === 'permissions' && (
                <div className="settings-group">
                  <div className="settings-group-title">
                    COMMAND ALLOWLIST ({settings.allowList.length})
                  </div>
                  <div className="settings-list-box">
                    {settings.allowList.length === 0 ? (
                      <div className="settings-empty">no always-allowed command rules</div>
                    ) : (
                      settings.allowList.map((rule) => (
                        <div key={rule} className="settings-list-item">
                          <span className="settings-list-text">{rule}</span>
                          <button
                            type="button"
                            className="quiet-link"
                            disabled={listControlsDisabled}
                            onClick={() => removeListItem('allowList', rule)}
                            aria-label={`Remove ${rule}`}
                          >
                            ×
                          </button>
                        </div>
                      ))
                    )}
                    <form
                      className="settings-add-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addListItem('allowList', newAllowRule, () => setNewAllowRule(''));
                      }}
                    >
                      <input
                        type="text"
                        className="settings-input"
                        value={newAllowRule}
                        disabled={listControlsDisabled}
                        onChange={(e) => setNewAllowRule(e.target.value)}
                        placeholder="command(pytest) or command(npm test)"
                        aria-label="Add command allowlist rule"
                      />
                      <button type="submit" className="settings-seg-btn" data-active="true" disabled={listControlsDisabled}>
                        + add
                      </button>
                    </form>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    COMMAND DENYLIST ({settings.denyList.length})
                  </div>
                  <div className="settings-list-box">
                    {settings.denyList.length === 0 ? (
                      <div className="settings-empty">no blocked command rules</div>
                    ) : (
                      settings.denyList.map((rule) => (
                        <div key={rule} className="settings-list-item">
                          <span className="settings-list-text" style={{ color: 'var(--ansi-red)' }}>
                            {rule}
                          </span>
                          <button
                            type="button"
                            className="quiet-link"
                            disabled={listControlsDisabled}
                            onClick={() => removeListItem('denyList', rule)}
                            aria-label={`Remove ${rule}`}
                          >
                            ×
                          </button>
                        </div>
                      ))
                    )}
                    <form
                      className="settings-add-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addListItem('denyList', newDenyRule, () => setNewDenyRule(''));
                      }}
                    >
                      <input
                        type="text"
                        className="settings-input"
                        value={newDenyRule}
                        disabled={listControlsDisabled}
                        onChange={(e) => setNewDenyRule(e.target.value)}
                        placeholder="command(rm -rf)"
                        aria-label="Add command denylist rule"
                      />
                      <button type="submit" className="settings-seg-btn" disabled={listControlsDisabled}>
                        + block
                      </button>
                    </form>
                  </div>

                  <div className="settings-group-title-row" style={{ marginTop: 14 }}>
                    <span className="settings-group-title">
                      TRUSTED WORKSPACES ({settings.trustedWorkspaces.length})
                    </span>
                    {!isCurrentTrusted && cwd && (
                      <button
                        type="button"
                        className="quiet-link"
                        data-active="true"
                        disabled={listControlsDisabled}
                        onClick={() => addListItem('trustedWorkspaces', cwd, () => {})}
                      >
                        + trust {folderLabel(cwd)}
                      </button>
                    )}
                  </div>
                  <div className="settings-list-box">
                    {settings.trustedWorkspaces.length === 0 ? (
                      <div className="settings-empty">no trusted workspaces saved</div>
                    ) : (
                      settings.trustedWorkspaces.map((ws) => (
                        <div key={ws} className="settings-list-item">
                          <span className="settings-list-text">
                            {shortHome(ws)}
                          </span>
                          <button
                            type="button"
                            className="quiet-link"
                            disabled={listControlsDisabled}
                            onClick={() => removeListItem('trustedWorkspaces', ws)}
                            aria-label={`Untrust ${ws}`}
                          >
                            ×
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* 04 APPEARANCE */}
              {section === 'appearance' && (
                <div className="settings-group">
                  <div className="settings-group-title">TERMINAL DISPLAY</div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Color Palette</div>
                      <div className="settings-row-desc">TUI phosphor theme (/theme)</div>
                    </div>
                    <div className="settings-theme-swatches" role="group" aria-label="Color palette">
                      {THEME_OPTIONS.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={theme === t.id}
                          className="settings-theme-card"
                          data-active={theme === t.id}
                          onClick={() => onSelectTheme(t.id)}
                        >
                          <span
                            className="settings-theme-chip"
                            style={{ background: t.bg, borderColor: t.accent }}
                            aria-hidden="true"
                          >
                            <span style={{ background: t.accent }} />
                            <span style={{ background: t.secondary }} />
                          </span>
                          <span className="settings-theme-name">{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Conversation Width</div>
                      <div className="settings-row-desc">
                        Maximum character column width for the transcript
                      </div>
                    </div>
                    <div className="settings-seg">
                      {WIDTH_OPTIONS.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          className="settings-seg-btn"
                          data-active={conversationWidth === w.id}
                          onClick={() => onSelectConversationWidth(w.id)}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {window.agyDesktop?.setWindowAppearance && (
                    <>
                      <div className="settings-group-title-row settings-text-heading">
                        <span className="settings-group-title">WINDOW</span>
                        <button type="button" className="quiet-link" aria-label="Reset window appearance"
                          disabled={interfaceOpacity === DEFAULT_APPEARANCE.interfaceOpacity && backdropBlur === DEFAULT_APPEARANCE.backdropBlur}
                          onClick={() => onChangeAppearance({
                            interfaceOpacity: DEFAULT_APPEARANCE.interfaceOpacity, backdropBlur: DEFAULT_APPEARANCE.backdropBlur,
                          })}>
                          reset defaults
                        </button>
                      </div>
                      {([
                        { key: 'interfaceOpacity', label: 'Interface Opacity', min: MIN_INTERFACE_OPACITY, value: interfaceOpacity,
                          description: 'Lower to see through the entire window.' },
                        { key: 'backdropBlur', label: 'Backdrop Blur', min: 0, value: backdropBlur,
                          description: 'Softens what’s behind AGY. Visible below 100% interface opacity.' },
                      ] as const).map(({ key, label, min, value, description }) => (
                        <div className="settings-row" key={key}>
                          <div className="settings-row-info">
                            <label className="settings-row-label" htmlFor={key}>{label}</label>
                            <div className="settings-row-desc" id={key + '-desc'}>{description}</div>
                          </div>
                          <div className="settings-text-control">
                            <input id={key} type="range" className="settings-opacity-slider" min={min} max={100}
                              value={value} aria-valuetext={`${value}%`} aria-describedby={key + '-desc'}
                              onChange={(e) => onChangeAppearance({ [key]: e.currentTarget.valueAsNumber })} />
                            <output className="settings-text-value" htmlFor={key}>{value}%</output>
                          </div>
                        </div>
                      ))}
                    </>
                  )}

                  <div className="settings-group-title-row" style={{ marginTop: 14 }}>
                    <span className="settings-group-title">FONTS</span>
                    {(textFont !== 'Maple Mono Normal' ||
                      codeFont !== 'JetBrains Mono' ||
                      fontSize !== 13) && (
                      <button
                        type="button"
                        className="quiet-link"
                        onClick={() => {
                          onSelectTextFont('Maple Mono Normal');
                          onSelectCodeFont('JetBrains Mono');
                          onSelectFontSize(13);
                        }}
                      >
                        reset defaults
                      </button>
                    )}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Typography Mode</div>
                      <div className="settings-row-desc">
                        Monospace TUI or hybrid prose paragraphs (/font)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={fontMode === 'tui-mono'}
                        onClick={() => onSelectFontMode('tui-mono')}
                      >
                        tui mono
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={fontMode === 'hybrid-prose'}
                        onClick={() => onSelectFontMode('hybrid-prose')}
                      >
                        hybrid prose
                      </button>
                    </div>
                  </div>

                  <div className="settings-row settings-row-stack">
                    <div className="settings-row-top">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Text Font</div>
                        <div className="settings-row-desc">
                          UI chrome & conversation text ({textFont})
                        </div>
                      </div>
                      <form
                        className="settings-inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const v = customTextFont.trim();
                          if (v) {
                            onSelectTextFont(v);
                            setCustomTextFont('');
                            setSavePulse((n) => n + 1);
                          }
                        }}
                      >
                        <input
                          type="text"
                          className="settings-input settings-input-compact"
                          value={customTextFont}
                          onChange={(e) => setCustomTextFont(e.target.value)}
                          placeholder="custom font…"
                          aria-label="Custom text font family"
                        />
                        <button type="submit" className="settings-seg-btn">
                          set
                        </button>
                      </form>
                    </div>
                    <div className="settings-font-chips">
                      {FONT_PRESETS.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className="settings-seg-btn"
                          data-active={textFont === f}
                          style={{ fontFamily: `'${f}', monospace` }}
                          onClick={() => {
                            onSelectTextFont(f);
                            setSavePulse((n) => n + 1);
                          }}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row settings-row-stack">
                    <div className="settings-row-top">
                      <div className="settings-row-info">
                        <div className="settings-row-label">Code Block Font</div>
                        <div className="settings-row-desc">
                          Code fences, inline code, diffs & terminal output ({codeFont})
                        </div>
                      </div>
                      <form
                        className="settings-inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const v = customCodeFont.trim();
                          if (v) {
                            onSelectCodeFont(v);
                            setCustomCodeFont('');
                            setSavePulse((n) => n + 1);
                          }
                        }}
                      >
                        <input
                          type="text"
                          className="settings-input settings-input-compact"
                          value={customCodeFont}
                          onChange={(e) => setCustomCodeFont(e.target.value)}
                          placeholder="custom font…"
                          aria-label="Custom code block font family"
                        />
                        <button type="submit" className="settings-seg-btn">
                          set
                        </button>
                      </form>
                    </div>
                    <div className="settings-font-chips">
                      {FONT_PRESETS.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className="settings-seg-btn"
                          data-active={codeFont === f}
                          style={{ fontFamily: `'${f}', monospace` }}
                          onClick={() => {
                            onSelectCodeFont(f);
                            setSavePulse((n) => n + 1);
                          }}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Base Font Size</div>
                      <div className="settings-row-desc">Scales conversation & input text size</div>
                    </div>
                    <div className="settings-seg">
                      {FONT_SIZE_OPTIONS.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          className="settings-seg-btn"
                          data-active={fontSize === sz}
                          onClick={() => {
                            onSelectFontSize(sz);
                            setSavePulse((n) => n + 1);
                          }}
                        >
                          {sz}px
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-group-title-row settings-text-heading">
                    <span className="settings-group-title">TEXT APPEARANCE</span>
                    <button
                      type="button"
                      className="quiet-link"
                      aria-label="Reset text appearance"
                      disabled={textColor === DEFAULT_APPEARANCE.textColor && textOpacity === DEFAULT_APPEARANCE.textOpacity}
                      onClick={() => onChangeAppearance({
                        textColor: DEFAULT_APPEARANCE.textColor, textOpacity: DEFAULT_APPEARANCE.textOpacity,
                      })}
                    >
                      reset defaults
                    </button>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <label className="settings-row-label" htmlFor="settings-text-color">Text Color</label>
                      <div className="settings-row-desc">Chat and interface text. Accent colors stay unchanged.</div>
                    </div>
                    <div className="settings-text-control">
                      {(() => {
                        const effective = resolveTextColorForTheme(textColor, theme);
                        const autoFallback = Boolean(textColor && !effective);
                        return (
                          <>
                            <span className="settings-text-value">
                              {autoFallback
                                ? `${textColor!.toUpperCase()} (auto)`
                                : textColor?.toUpperCase() ?? 'theme default'}
                            </span>
                            <input
                              id="settings-text-color"
                              type="color"
                              className="settings-color-picker"
                              value={effective ?? themeTextColor}
                              title={
                                autoFallback
                                  ? 'Saved color has low contrast on this theme — using theme default automatically'
                                  : undefined
                              }
                              onChange={(e) => onChangeAppearance({ textColor: e.currentTarget.value })}
                            />
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <label className="settings-row-label" htmlFor="settings-text-opacity">Text Opacity</label>
                    </div>
                    <div className="settings-text-control">
                      <input
                        id="settings-text-opacity"
                        type="range"
                        className="settings-opacity-slider"
                        min={MIN_TEXT_OPACITY}
                        max={100}
                        value={textOpacity}
                        aria-valuetext={`${textOpacity}%`}
                        onChange={(e) => onChangeAppearance({ textOpacity: e.currentTarget.valueAsNumber })}
                      />
                      <output className="settings-text-value" htmlFor="settings-text-opacity">{textOpacity}%</output>
                    </div>
                  </div>

                  <div className="settings-font-preview">
                    <div className="settings-font-preview-line">
                      <span className="settings-font-preview-tag">TEXT</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize, color: 'var(--text-fg-primary)' }}>
                        C₆ rotational invariance fixes η_H(T) · 0123456789
                      </span>
                    </div>
                    <div className="settings-font-preview-line">
                      <span className="settings-font-preview-tag">CODE</span>
                      <span
                        style={{
                          fontFamily: 'var(--font-code)',
                          fontSize: Math.max(11, fontSize - 1),
                          color: 'var(--ansi-cyan)',
                        }}
                      >
                        def hall_viscosity(kx: float, ky: float) -&gt; float: return 0.5 * hbar
                      </span>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    CRT & MOTION
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">CRT Scanlines & Dot Grid</div>
                      <div className="settings-row-desc">
                        Subtle scanline overlay and 16px matrix (/crt)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={crtEnabled}
                        onClick={() => onSetCrt(true)}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!crtEnabled}
                        onClick={() => onSetCrt(false)}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Ambient Effects</div>
                      <div className="settings-row-desc">
                        Pane highlights, hover sweeps, and tap rings (/fx)
                      </div>
                    </div>
                    <div className="settings-seg">
                      {(['full', 'calm', 'off'] as FxLevel[]).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          className="settings-seg-btn"
                          data-active={fxLevel === lvl}
                          onClick={() => onSelectFxLevel(lvl)}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Startup Sequence</div>
                      <div className="settings-row-desc">CRT power-on POST check (/boot)</div>
                    </div>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      onClick={() => {
                        onClose();
                        onReplayBoot();
                      }}
                    >
                      ↻ replay boot
                    </button>
                  </div>
                </div>
              )}

              {/* 04 GIT */}
              {section === 'git' && (
                <div className="settings-group">
                  <div className="settings-group-title">GIT INTEGRATION &amp; PER-PROMPT DIFFS</div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Git Integration</div>
                      <div className="settings-row-desc">
                        Enable Git Workbench (changes, commit, log, branches, stash) and prompt diffs
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={gitPrefs.enabled}
                        onClick={() => onUpdateGitPrefs({ enabled: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!gitPrefs.enabled}
                        onClick={() => onUpdateGitPrefs({ enabled: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Per-Prompt Diffs</div>
                      <div className="settings-row-desc">
                        Show a unified diff card after every new prompt (Git snapshots in repos, tool diffs elsewhere)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={gitPrefs.showPromptDiff}
                        onClick={() => onUpdateGitPrefs({ showPromptDiff: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!gitPrefs.showPromptDiff}
                        onClick={() => onUpdateGitPrefs({ showPromptDiff: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Auto-Expand Prompt Diffs</div>
                      <div className="settings-row-desc">
                        Expand each new prompt diff card automatically (off keeps it neatly folded)
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.showPromptDiff}
                        data-active={gitPrefs.autoExpandPromptDiff}
                        onClick={() => onUpdateGitPrefs({ autoExpandPromptDiff: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.showPromptDiff}
                        data-active={!gitPrefs.autoExpandPromptDiff}
                        onClick={() => onUpdateGitPrefs({ autoExpandPromptDiff: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Include Untracked Files</div>
                      <div className="settings-row-desc">
                        Include newly created untracked files in prompt diffs, status counts, and stashes
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={gitPrefs.includeUntracked}
                        onClick={() => onUpdateGitPrefs({ includeUntracked: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={!gitPrefs.includeUntracked}
                        onClick={() => onUpdateGitPrefs({ includeUntracked: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Status Bar Branch Indicator</div>
                      <div className="settings-row-desc">
                        Show live git:(branch) and changed-file count in the bottom terminal status line
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={gitPrefs.showStatusBarBranch}
                        onClick={() => onUpdateGitPrefs({ showStatusBarBranch: true })}
                      >
                        on
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={!gitPrefs.showStatusBarBranch}
                        onClick={() => onUpdateGitPrefs({ showStatusBarBranch: false })}
                      >
                        off
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    WORKBENCH
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">Git Workbench</div>
                      <div className="settings-row-desc">
                        Stage, unstage, discard, commit, inspect commit log, switch branches &amp; manage stashes (/git · Ctrl+R)
                      </div>
                    </div>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      data-active="true"
                      disabled={!gitPrefs.enabled}
                      onClick={() => {
                        onClose();
                        onOpenGitPanel();
                      }}
                    >
                      open git →
                    </button>
                  </div>
                </div>
              )}

              {/* 05 SYSTEM */}
              {section === 'system' && (
                <div className="settings-group">
                  <div className="settings-group-title">ANTIGRAVITY RUNTIME</div>

                  <div className="settings-kv-list">
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">backend</span>
                      <span className="settings-kv-v">
                        {agentVersion ? `agy acp v${agentVersion}` : 'agy acp (local stdio)'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">account tier</span>
                      <span className="settings-kv-v" style={{ color: 'var(--accent-bright)' }}>
                        {tierName || 'Google AI'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">workspace</span>
                      <span className="settings-kv-v">{shortHome(cwd)}</span>
                    </div>
                    {settings.remoteControlHostname && (
                      <div className="settings-kv-row">
                        <span className="settings-kv-k">remote host</span>
                        <span className="settings-kv-v">{settings.remoteControlHostname}</span>
                      </div>
                    )}
                    {settings.configPaths && (
                      <>
                        <div className="settings-kv-row">
                          <span className="settings-kv-k">cli settings</span>
                          <span className="settings-kv-v">
                            {shortHome(settings.configPaths.cliSettings)}
                          </span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-k">desktop config</span>
                          <span className="settings-kv-v">
                            {shortHome(settings.configPaths.desktopConfig)} (read-only)
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {settings.plugins.length > 0 && (
                    <>
                      <div className="settings-group-title" style={{ marginTop: 14 }}>
                        INSTALLED PLUGINS
                      </div>
                      <div className="settings-list-box">
                        {settings.plugins.map((pl) => (
                          <div key={pl.name} className="settings-list-item">
                            <span className="settings-list-text">{pl.name}</span>
                            <span
                              style={{
                                fontSize: 10.5,
                                color: pl.enabled ? 'var(--ansi-green)' : 'var(--fg-dim)',
                              }}
                            >
                              {pl.enabled ? 'enabled' : 'disabled'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    DIAGNOSTICS & SHORTCUTS
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      onClick={() => {
                        onClose();
                        onOpenUsage();
                      }}
                    >
                      view account quota (/usage)
                    </button>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                    >
                      keyboard bindings (/shortcuts)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
