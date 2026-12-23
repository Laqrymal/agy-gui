import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePresence } from '../hooks/usePresence';
import { PaneLock, type FxLevel } from './AmbientFx';
import { EffortSlider } from './EffortSlider';
import { DecodeText } from './TerminalWidgets';
import { DEFAULT_APPEARANCE, MIN_INTERFACE_OPACITY, MIN_TEXT_OPACITY, resolveTextColorForTheme } from '../data/appearance';
import { useI18n } from '../i18n';
import type {
  AgySettingsData,
  AppearancePreferences,
  ConfigOption,
  ConversationWidth,
  FontMode,
  GitPreferences,
  Locale,
  QueuedMessagePolicy,
  ThemeId,
} from '../types/acp';

export type SettingsSection = 'general' | 'security' | 'permissions' | 'git' | 'appearance' | 'system';

const SECTIONS: Array<{ id: SettingsSection; num: string; label: string; zhLabel: string; heading: string; zhHeading: string }> = [
  { id: 'general', num: '01', label: 'general', zhLabel: '通用', heading: 'GENERAL · SESSION & WORKFLOW', zhHeading: '通用 · 会话与工作流' },
  { id: 'security', num: '02', label: 'agent & security', zhLabel: '代理与安全', heading: 'AGENT & SECURITY POLICY', zhHeading: '代理与安全策略' },
  { id: 'permissions', num: '03', label: 'permissions', zhLabel: '权限管理', heading: 'PERMISSIONS & TRUSTED WORKSPACES', zhHeading: '权限与受信任工作区' },
  { id: 'git', num: '04', label: 'git', zhLabel: 'git', heading: 'GIT · DIFFS & REPOSITORY', zhHeading: 'GIT · 差异与仓库' },
  { id: 'appearance', num: '05', label: 'appearance', zhLabel: '外观', heading: 'APPEARANCE · CRT & MOTION', zhHeading: '外观 · 主题与动效' },
  { id: 'system', num: '06', label: 'system', zhLabel: '系统', heading: 'RUNTIME & CONFIGURATION', zhHeading: '运行环境与配置' },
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
  language: Locale;
  onSelectLanguage: (language: Locale) => void;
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
  language,
  onSelectLanguage,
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
  const { tr } = useI18n();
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
              <DecodeText text={tr('SETTINGS', '系统设置')} trigger={openCountRef.current} />
            </span>
            <span className="settings-mode-note">
              {tr('live · official agy acp + settings.json', '实时生效 · 官方 agy acp + settings.json')}
            </span>
          </div>

          <div className="settings-header-right">
            <span className="settings-save-anchor">
              {savePulse > 0 && <span key={savePulse} className="cytus-ring" />}
              {saveState === 'saving' && <span className="settings-save-pill">{tr('saving…', '保存中…')}</span>}
              {saveState === 'saved' && (
                <span className="settings-save-pill" data-state="ok">
                  {tr('saved', '已保存')}
                </span>
              )}
              {saveState === 'error' && (
                <span className="settings-save-pill" data-state="err">
                  {tr('save failed', '保存失败')}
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
                <span>{tr(s.label, s.zhLabel)}</span>
              </button>
            ))}

            <div className="settings-rail-foot">
              <div>{tr('keys 1–6 · esc', '按键 1–6 · esc')}</div>
              <div style={{ color: 'var(--fg-dim)' }}>{tr('⌘, toggle', '⌘, 开关')}</div>
            </div>
          </nav>

          <div className="settings-pane">
            <div className="settings-pane-head">
              <span className="settings-pane-kicker">
                [{activeMeta.num}]{' '}
                <DecodeText text={tr(activeMeta.heading, activeMeta.zhHeading)} trigger={sectionTick} />
              </span>
              {loading && <span className="settings-loading-note">{tr('syncing…', '同步中…')}</span>}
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
                  <div className="settings-group-title">{tr('LANGUAGE', '语言')}</div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Interface Language', '界面语言')}</div>
                      <div className="settings-row-desc">
                        {tr('Switch UI and macOS menus between English and Chinese (/lang)', '在英文与简体中文之间切换界面与 macOS 菜单 (/lang)')}
                      </div>
                    </div>
                    <div className="settings-seg" role="group" aria-label="Interface language">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        aria-pressed={language === 'en'}
                        data-active={language === 'en'}
                        onClick={() => {
                          onSelectLanguage('en');
                          setSavePulse((n) => n + 1);
                        }}
                      >
                        English
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        aria-pressed={language === 'zh'}
                        data-active={language === 'zh'}
                        onClick={() => {
                          onSelectLanguage('zh');
                          setSavePulse((n) => n + 1);
                        }}
                      >
                        中文
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    {tr('ACTIVE SESSION (AGY ACP)', '当前会话 (AGY ACP)')}
                  </div>

                  {modelOpt && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-label">{tr('Model Selection', '模型选择')}</div>
                        <div className="settings-row-desc">
                          {tr('Active model sent via official session/set_config_option', '通过官方 session/set_config_option 切换当前模型')}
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
                        <div className="settings-row-label">{tr('Reasoning Effort', '思考深度')}</div>
                        <div className="settings-row-desc">
                          {tr('Slide or click to set thinking budget depth per turn', '拖动或点击以设置每轮推理的思考预算')}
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
                    {tr('CLI & WORKFLOW', 'CLI 与工作流')}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Queued Messages', '排队消息策略')}</div>
                      <div className="settings-row-desc">
                        {tr('Delivery strategy for messages typed mid-turn (settings.json)', '在模型回复期间发送消息的投递方式（settings.json）')}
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
                            {v === 'send-immediately' ? tr('immediate', '立即插入') : tr('next turn', '下一轮')}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Verbose Steps', '详细步骤输出')}</div>
                      <div className="settings-row-desc">
                        {tr('Detailed reasoning and tool output verbosity (settings.json)', '控制推理与工具调用输出的详细程度（settings.json）')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.verboseSteps}
                        onClick={() => void persistPatch({ verboseSteps: true })}
                      >
                        {tr('high', '详细')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.verboseSteps}
                        onClick={() => void persistPatch({ verboseSteps: false })}
                      >
                        {tr('normal', '标准')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    {tr('APP PREFERENCES', '应用偏好')}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Completion Notifications', '完成通知')}</div>
                      <div className="settings-row-desc">
                        {tr('Browser alert when a background turn finishes', '后台对话回复完成时弹出系统通知')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.notifications}
                        onClick={() => void persistPatch({ notifications: true })}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.notifications}
                        onClick={() => void persistPatch({ notifications: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Keep Computer Awake', '保持电脑唤醒')}</div>
                      <div className="settings-row-desc">
                        {tr('Preference note for long-running sessions', '长时间运行任务时的防休眠偏好设置')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.keepComputerAwake}
                        onClick={() => void persistPatch({ keepComputerAwake: true })}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.keepComputerAwake}
                        onClick={() => void persistPatch({ keepComputerAwake: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Auto-Check Updates', '自动检查更新')}</div>
                      <div className="settings-row-desc">
                        {tr('Notify when a newer Antigravity CLI release is available', '当有新版 Antigravity CLI 发布时提醒')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.autoCheckUpdates}
                        onClick={() => void persistPatch({ autoCheckUpdates: true })}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.autoCheckUpdates}
                        onClick={() => void persistPatch({ autoCheckUpdates: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 02 AGENT & SECURITY */}
              {section === 'security' && (
                <div className="settings-group">
                  <div className="settings-group-title">{tr('SESSION EXECUTION MODE (AGY ACP)', '会话执行模式 (AGY ACP)')}</div>

                  {modeOpt && (
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-label">{tr('Agent Execution Mode', '代理执行模式')}</div>
                        <div className="settings-row-desc">
                          {tr('Live ACP approval mode (Shift+Tab cycles in prompt)', '实时 ACP 审批模式（在输入框中按 Shift+Tab 可循环切换）')}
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
                      <div className="settings-row-label">{tr('Non-Workspace File Access', '非工作区文件访问')}</div>
                      <div className="settings-row-desc">
                        {tr('Official CLI setting (allowNonWorkspaceAccess in settings.json)', '官方 CLI 设置（settings.json 中的 allowNonWorkspaceAccess）')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={settings.allowNonWorkspaceAccess}
                        onClick={() => void persistPatch({ allowNonWorkspaceAccess: true })}
                      >
                        {tr('allow', '允许')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!settings.allowNonWorkspaceAccess}
                        onClick={() => void persistPatch({ allowNonWorkspaceAccess: false })}
                      >
                        {tr('ask / restrict', '询问 / 限制')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title-row" style={{ marginTop: 14 }}>
                    <span className="settings-group-title">
                      {tr('DESKTOP SANDBOX & HOST POLICIES (READ-ONLY)', '桌面沙箱与宿主策略（只读）')}
                    </span>
                    <span className="settings-override-tag" data-override="false">
                      {settings.desktopSecurity.configured ? tr('desktop configuration', '桌面端配置') : tr('unconfigured', '未配置')}
                    </span>
                  </div>

                  <div className="settings-kv-list">
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('terminal sandbox', '终端沙箱')}</span>
                      <span
                        className="settings-kv-v"
                        style={{
                          color: settings.desktopSecurity.terminalSandbox
                            ? 'var(--ansi-green)'
                            : 'var(--ansi-yellow)',
                        }}
                      >
                        {settings.desktopSecurity.terminalSandbox === null
                          ? tr('UNKNOWN', '未知')
                          : settings.desktopSecurity.terminalSandbox ? tr('ENABLED', '已启用') : tr('DISABLED', '已禁用')}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('auto-execution', '自动执行策略')}</span>
                      <span className="settings-kv-v">
                        {settings.desktopSecurity.configured ? settings.desktopSecurity.autoExecutionPolicy : tr('UNKNOWN', '未知')}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('desktop file policy', '桌面文件策略')}</span>
                      <span className="settings-kv-v">
                        {settings.desktopSecurity.configured ? settings.desktopSecurity.nonWorkspaceFileAccessPolicy : tr('UNKNOWN', '未知')}
                      </span>
                    </div>
                    {settings.desktopSecurity.permissionPreset && (
                      <div className="settings-kv-row">
                        <span className="settings-kv-k">{tr('permission preset', '权限预设')}</span>
                        <span className="settings-kv-v">
                          {settings.desktopSecurity.permissionPreset}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="settings-policy-note">
                    {tr('Host sandbox & desktop policies are read directly from ', '宿主沙箱与桌面策略直接读取自 ')}
                    <code>~/.gemini/config/config.json</code>
                    {tr(' and are never bypassed or modified by this browser interface.', '，本界面绝不会绕过或篡改这些策略。')}
                  </div>
                </div>
              )}

              {/* 03 PERMISSIONS */}
              {section === 'permissions' && (
                <div className="settings-group">
                  <div className="settings-group-title">
                    {tr(`COMMAND ALLOWLIST (${settings.allowList.length})`, `命令白名单 (${settings.allowList.length})`)}
                  </div>
                  <div className="settings-list-box">
                    {settings.allowList.length === 0 ? (
                      <div className="settings-empty">{tr('no always-allowed command rules', '暂无始终允许的命令规则')}</div>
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
                        placeholder={tr('command(pytest) or command(npm test)', '例如 command(pytest) 或 command(npm test)')}
                        aria-label="Add command allowlist rule"
                      />
                      <button type="submit" className="settings-seg-btn" data-active="true" disabled={listControlsDisabled}>
                        {tr('+ add', '+ 添加')}
                      </button>
                    </form>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    {tr(`COMMAND DENYLIST (${settings.denyList.length})`, `命令黑名单 (${settings.denyList.length})`)}
                  </div>
                  <div className="settings-list-box">
                    {settings.denyList.length === 0 ? (
                      <div className="settings-empty">{tr('no blocked command rules', '暂无禁止执行的命令规则')}</div>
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
                        {tr('+ block', '+ 禁止')}
                      </button>
                    </form>
                  </div>

                  <div className="settings-group-title-row" style={{ marginTop: 14 }}>
                    <span className="settings-group-title">
                      {tr(`TRUSTED WORKSPACES (${settings.trustedWorkspaces.length})`, `受信任工作区 (${settings.trustedWorkspaces.length})`)}
                    </span>
                    {!isCurrentTrusted && cwd && (
                      <button
                        type="button"
                        className="quiet-link"
                        data-active="true"
                        disabled={listControlsDisabled}
                        onClick={() => addListItem('trustedWorkspaces', cwd, () => {})}
                      >
                        {tr(`+ trust ${folderLabel(cwd)}`, `+ 信任 ${folderLabel(cwd)}`)}
                      </button>
                    )}
                  </div>
                  <div className="settings-list-box">
                    {settings.trustedWorkspaces.length === 0 ? (
                      <div className="settings-empty">{tr('no trusted workspaces saved', '尚未保存受信任的工作区')}</div>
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
                  <div className="settings-group-title">{tr('TERMINAL DISPLAY', '终端显示')}</div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Color Palette', '配色主题')}</div>
                      <div className="settings-row-desc">{tr('TUI phosphor theme (/theme)', '终端主题配色 (/theme)')}</div>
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
                      <div className="settings-row-label">{tr('Conversation Width', '对话栏宽度')}</div>
                      <div className="settings-row-desc">
                        {tr('Maximum character column width for the transcript', '对话正文区域的最大字符列宽')}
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
                          {w.id === 'full' ? tr('full', '全宽') : w.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {window.agyDesktop?.setWindowAppearance && (
                    <>
                      <div className="settings-group-title-row settings-text-heading">
                        <span className="settings-group-title">{tr('WINDOW', '窗口质感')}</span>
                        <button type="button" className="quiet-link" aria-label="Reset window appearance"
                          disabled={interfaceOpacity === DEFAULT_APPEARANCE.interfaceOpacity && backdropBlur === DEFAULT_APPEARANCE.backdropBlur}
                          onClick={() => onChangeAppearance({
                            interfaceOpacity: DEFAULT_APPEARANCE.interfaceOpacity, backdropBlur: DEFAULT_APPEARANCE.backdropBlur,
                          })}>
                          {tr('reset defaults', '恢复默认')}
                        </button>
                      </div>
                      {([
                        { key: 'interfaceOpacity', label: tr('Interface Opacity', '界面不透明度'), min: MIN_INTERFACE_OPACITY, value: interfaceOpacity,
                          description: tr('Lower to see through the entire window.', '调低以透出窗口后方的桌面内容。') },
                        { key: 'backdropBlur', label: tr('Backdrop Blur', '背景毛玻璃模糊'), min: 0, value: backdropBlur,
                          description: tr('Softens what’s behind AGY. Visible below 100% interface opacity.', '柔化 AGY 后方画面，在界面不透明度低于 100% 时生效。') },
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
                    <span className="settings-group-title">{tr('FONTS', '字体设置')}</span>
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
                        {tr('reset defaults', '恢复默认')}
                      </button>
                    )}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Typography Mode', '排版模式')}</div>
                      <div className="settings-row-desc">
                        {tr('Monospace TUI or hybrid prose paragraphs (/font)', '纯等宽终端风或混排阅读段落 (/font)')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={fontMode === 'tui-mono'}
                        onClick={() => onSelectFontMode('tui-mono')}
                      >
                        {tr('tui mono', '纯等宽')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={fontMode === 'hybrid-prose'}
                        onClick={() => onSelectFontMode('hybrid-prose')}
                      >
                        {tr('hybrid prose', '混排阅读')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row settings-row-stack">
                    <div className="settings-row-top">
                      <div className="settings-row-info">
                        <div className="settings-row-label">{tr('Text Font', '正文字体')}</div>
                        <div className="settings-row-desc">
                          {tr(`UI chrome & conversation text (${textFont})`, `界面与对话正文字体（${textFont}）`)}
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
                          placeholder={tr('custom font…', '自定义字体…')}
                          aria-label="Custom text font family"
                        />
                        <button type="submit" className="settings-seg-btn">
                          {tr('set', '应用')}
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
                        <div className="settings-row-label">{tr('Code Block Font', '代码块字体')}</div>
                        <div className="settings-row-desc">
                          {tr(`Code fences, inline code, diffs & terminal output (${codeFont})`, `代码块、行内代码、差异与终端输出（${codeFont}）`)}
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
                          placeholder={tr('custom font…', '自定义字体…')}
                          aria-label="Custom code block font family"
                        />
                        <button type="submit" className="settings-seg-btn">
                          {tr('set', '应用')}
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
                      <div className="settings-row-label">{tr('Base Font Size', '基础字号')}</div>
                      <div className="settings-row-desc">{tr('Scales conversation & input text size', '调节对话与输入区域的字体大小')}</div>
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
                    <span className="settings-group-title">{tr('TEXT APPEARANCE', '文字外观')}</span>
                    <button
                      type="button"
                      className="quiet-link"
                      aria-label="Reset text appearance"
                      disabled={textColor === DEFAULT_APPEARANCE.textColor && textOpacity === DEFAULT_APPEARANCE.textOpacity}
                      onClick={() => onChangeAppearance({
                        textColor: DEFAULT_APPEARANCE.textColor, textOpacity: DEFAULT_APPEARANCE.textOpacity,
                      })}
                    >
                      {tr('reset defaults', '恢复默认')}
                    </button>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <label className="settings-row-label" htmlFor="settings-text-color">{tr('Text Color', '文字颜色')}</label>
                      <div className="settings-row-desc">{tr('Chat and interface text. Accent colors stay unchanged.', '仅修改正文与界面文字颜色，保留主题强调色。')}</div>
                    </div>
                    <div className="settings-text-control">
                      {(() => {
                        const effective = resolveTextColorForTheme(textColor, theme);
                        const autoFallback = Boolean(textColor && !effective);
                        return (
                          <>
                            <span className="settings-text-value">
                              {autoFallback
                                ? `${textColor!.toUpperCase()} (${tr('auto', '自动')})`
                                : textColor?.toUpperCase() ?? tr('theme default', '跟随主题')}
                            </span>
                            <input
                              id="settings-text-color"
                              type="color"
                              className="settings-color-picker"
                              value={effective ?? themeTextColor}
                              title={
                                autoFallback
                                  ? tr('Saved color has low contrast on this theme — using theme default automatically', '已保存颜色在当前主题下对比度过低，已自动回退为主题默认文字色')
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
                      <label className="settings-row-label" htmlFor="settings-text-opacity">{tr('Text Opacity', '文字不透明度')}</label>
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
                      <span className="settings-font-preview-tag">{tr('TEXT', '正文')}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize, color: 'var(--text-fg-primary)' }}>
                        C₆ rotational invariance fixes η_H(T) · 0123456789
                      </span>
                    </div>
                    <div className="settings-font-preview-line">
                      <span className="settings-font-preview-tag">{tr('CODE', '代码')}</span>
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
                    {tr('CRT & MOTION', 'CRT 与动效')}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('CRT Scanlines & Dot Grid', 'CRT 扫描线与点阵背景')}</div>
                      <div className="settings-row-desc">
                        {tr('Subtle scanline overlay and 16px matrix (/crt)', '柔和的扫描线叠层与 16px 点阵背景 (/crt)')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={crtEnabled}
                        onClick={() => onSetCrt(true)}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!crtEnabled}
                        onClick={() => onSetCrt(false)}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Ambient Effects', '环境动效')}</div>
                      <div className="settings-row-desc">
                        {tr('Pane highlights, hover sweeps, and tap rings (/fx)', '面板高亮、悬停微光与点击涟漪 (/fx)')}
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
                          {lvl === 'full' ? tr('full', '完整') : lvl === 'calm' ? tr('calm', '柔和') : tr('off', '关闭')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Startup Sequence', '开机自检动画')}</div>
                      <div className="settings-row-desc">{tr('CRT power-on POST check (/boot)', '重播终端上电自检画面 (/boot)')}</div>
                    </div>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      onClick={() => {
                        onClose();
                        onReplayBoot();
                      }}
                    >
                      {tr('↻ replay boot', '↻ 重播开机动画')}
                    </button>
                  </div>
                </div>
              )}

              {/* 04 GIT */}
              {section === 'git' && (
                <div className="settings-group">
                  <div className="settings-group-title">{tr('GIT INTEGRATION & PER-PROMPT DIFFS', 'GIT 集成与单轮改动差异')}</div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Git Integration', 'Git 集成')}</div>
                      <div className="settings-row-desc">
                        {tr('Enable Git Workbench (changes, commit, log, branches, stash) and prompt diffs', '启用 Git 工作台（改动、提交、日志、分支、贮藏）与单轮差异卡片')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={gitPrefs.enabled}
                        onClick={() => onUpdateGitPrefs({ enabled: true })}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!gitPrefs.enabled}
                        onClick={() => onUpdateGitPrefs({ enabled: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Per-Prompt Diffs', '单轮改动差异')}</div>
                      <div className="settings-row-desc">
                        {tr('Show a unified diff card after every new prompt (Git snapshots in repos, tool diffs elsewhere)', '在每次回复后显示统一差异卡片（仓库中用 Git 快照，其他目录用工具差异）')}
                      </div>
                    </div>
                    <div className="settings-seg">
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={gitPrefs.showPromptDiff}
                        onClick={() => onUpdateGitPrefs({ showPromptDiff: true })}
                      >
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        data-active={!gitPrefs.showPromptDiff}
                        onClick={() => onUpdateGitPrefs({ showPromptDiff: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Auto-Expand Prompt Diffs', '自动展开改动卡片')}</div>
                      <div className="settings-row-desc">
                        {tr('Expand each new prompt diff card automatically (off keeps it neatly folded)', '自动展开新的差异卡片（关闭则保持折叠以节省空间）')}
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
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.showPromptDiff}
                        data-active={!gitPrefs.autoExpandPromptDiff}
                        onClick={() => onUpdateGitPrefs({ autoExpandPromptDiff: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Include Untracked Files', '包含未追踪文件')}</div>
                      <div className="settings-row-desc">
                        {tr('Include newly created untracked files in prompt diffs, status counts, and stashes', '在差异卡片、变更计数与贮藏中包含新建的未追踪文件')}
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
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={!gitPrefs.includeUntracked}
                        onClick={() => onUpdateGitPrefs({ includeUntracked: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Status Bar Branch Indicator', '状态栏分支指示')}</div>
                      <div className="settings-row-desc">
                        {tr('Show live git:(branch) and changed-file count in the bottom terminal status line', '在底部状态栏实时显示 git:(分支名) 与未提交改动数量')}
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
                        {tr('on', '开启')}
                      </button>
                      <button
                        type="button"
                        className="settings-seg-btn"
                        disabled={!gitPrefs.enabled}
                        data-active={!gitPrefs.showStatusBarBranch}
                        onClick={() => onUpdateGitPrefs({ showStatusBarBranch: false })}
                      >
                        {tr('off', '关闭')}
                      </button>
                    </div>
                  </div>

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    {tr('WORKBENCH', '工作台')}
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-label">{tr('Git Workbench', 'Git 工作台')}</div>
                      <div className="settings-row-desc">
                        {tr('Stage, unstage, discard, commit, inspect commit log, switch branches & manage stashes (/git · Ctrl+R)', '暂存、取消暂存、丢弃修改、提交、查看日志、切换分支与管理贮藏 (/git · Ctrl+R)')}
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
                      {tr('open git →', '打开 Git →')}
                    </button>
                  </div>
                </div>
              )}

              {/* 05 SYSTEM */}
              {section === 'system' && (
                <div className="settings-group">
                  <div className="settings-group-title">{tr('ANTIGRAVITY RUNTIME', 'ANTIGRAVITY 运行环境')}</div>

                  <div className="settings-kv-list">
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('backend', '后端协议')}</span>
                      <span className="settings-kv-v">
                        {agentVersion ? `agy acp v${agentVersion}` : tr('agy acp (local stdio)', 'agy acp（本地 stdio）')}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('account tier', '账户等级')}</span>
                      <span className="settings-kv-v" style={{ color: 'var(--accent-bright)' }}>
                        {tierName || 'Google AI'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-k">{tr('workspace', '当前工作区')}</span>
                      <span className="settings-kv-v">{shortHome(cwd)}</span>
                    </div>
                    {settings.remoteControlHostname && (
                      <div className="settings-kv-row">
                        <span className="settings-kv-k">{tr('remote host', '远程主机')}</span>
                        <span className="settings-kv-v">{settings.remoteControlHostname}</span>
                      </div>
                    )}
                    {settings.configPaths && (
                      <>
                        <div className="settings-kv-row">
                          <span className="settings-kv-k">{tr('cli settings', 'CLI 配置路径')}</span>
                          <span className="settings-kv-v">
                            {shortHome(settings.configPaths.cliSettings)}
                          </span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-k">{tr('desktop config', '桌面配置路径')}</span>
                          <span className="settings-kv-v">
                            {shortHome(settings.configPaths.desktopConfig)} ({tr('read-only', '只读')})
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {settings.plugins.length > 0 && (
                    <>
                      <div className="settings-group-title" style={{ marginTop: 14 }}>
                        {tr('INSTALLED PLUGINS', '已安装插件')}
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
                              {pl.enabled ? tr('enabled', '已启用') : tr('disabled', '已禁用')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="settings-group-title" style={{ marginTop: 14 }}>
                    {tr('DIAGNOSTICS & SHORTCUTS', '诊断与快捷键')}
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
                      {tr('view account quota (/usage)', '查看账户配额 (/usage)')}
                    </button>
                    <button
                      type="button"
                      className="settings-seg-btn"
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                    >
                      {tr('keyboard bindings (/shortcuts)', '键盘快捷键 (/shortcuts)')}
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
