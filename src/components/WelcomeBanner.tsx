import React, { useEffect, useMemo, useState } from 'react';
import { ARASAKA_WELCOME_STAGES } from '../data/arasakaWelcomeStages';
import { WELCOME_STAGES } from '../data/welcomeStages';
import type { ConfigOption, ThemeId } from '../types/acp';
import { DecodeText, isAmbientMotionDisabled, useAmbientMotionAllowed } from './TerminalWidgets';
import { effortIntensity } from './EffortSlider';
import { useI18n } from '../i18n';

interface WelcomeBannerProps {
  theme?: ThemeId;
  acpReady: boolean;
  acpError?: string;
  agentVersion?: string;
  tierName?: string;
  cwd: string;
  isStandalone?: boolean;
  configOptions: ConfigOption[];
  onPickFolder: () => void;
}

const ASCII_MARK = [
  ' ▄▄▄    ▄▄▄▄  ▄   ▄',
  '█▄▄▄█  █  ▄▄  ▀▄█▄▀',
  '█   █  ▀▄▄▄▀    █  ',
].join('\n');

// Official Cyberpunk 2077 Arasaka emblem + wordmark reshaped into 96×7 Braille dot-matrix.
const ARASAKA_BRAILLE_MARK = [
  '  ⣤⠾⠛⠛⠻⢶⣄    ⢀⣴⣾⣿⣿⣿⣷⣄   ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣧⡀  ⢀⣤⣶⣿⣿⣿⣿⣦⡀       ⣿⣿⣿⣿⣧⡀    ⣠⣶⣿⣿⣿⣿⣦⣄  ⢸⣿⣿⣷ ⢀⣴⣿⣿⣿⣿⠏⣠⣴⣾⣿⣿⣿⣶⣄  ',
  '⢀⡾⠁ ⣴⣶⣆ ⠙⣧  ⣴⣿⣿⣿⡿⠿⣿⣿⣿⣿⣦⡀⣿⣿⣿⠿⠿⠿⠿⠿⣿⣿⣿⣧ ⢠⣿⣿⣿⡿⠿⢿⣿⣿⣿⣦⡀⢀⣀⣀⣀⣀⡿⣿⣿⣿⣿⡧  ⢀⣾⣿⣿⣿⠿⢿⣿⣿⣿⣷⣄⢸⣿⣿⣿⣶⣿⣿⣿⡿⠋ ⣼⣿⣿⣿⠿⠿⣿⣿⣿⣷⣄',
  '⣾⢡⣴⣤⣿⣿⣿⣴⣦⡸⡇⢰⣿⣿⡿⠁  ⠈⠛⣿⣿⣿⡇⣿⣿⣿     ⠘⣿⣿⣿⢀⣿⣿⣿⠋   ⠙⢿⣿⣿⡇⠈⠻⣿⣿⣿⣿⣦⡀     ⣼⣿⣿⡟⠁  ⠈⠻⣿⣿⣿⢸⣿⣿⣿⣿⣿⠟⠋  ⣸⣿⣿⡟⠁  ⠈⠻⣿⣿⣿',
  '⣿⢺⣿⣿⡇⣿⢸⣿⣿⡇⣿⢸⣿⣿⡇     ⣿⣿⡿⠇⣿⣿⣿⣦⡀    ⠉⠉⠉⢸⣿⣿⣿     ⢸⣿⣿⠇⢀⣀⣀⡙⢿⣿⣿⣿⣶⣄   ⣿⣿⣿      ⣿⣿⡿⠸⣿⣿⣿⣿⡁    ⣿⣿⣿      ⣿⣿⡿',
  '⢿⡀⠉⠉⢻⣿⠟⠉⠉⢰⡇⠸⣿⣿⣷⡀    ⣿⣿⣷⡄⣾⣿⣿⣿⣿⣦⣄     ⠈⣿⣿⣿⣄    ⢸⣿⣿⡆⢸⣿⣿⣇ ⠙⠻⣿⣿⣿⣷⣄ ⢻⣿⣿⣧⡀    ⣿⣿⣷⢠⣾⣿⣿⣿⣿⣦⣄  ⢹⣿⣿⣧⡀    ⣿⣿⣷',
  '⠈⢷⡀  ⣿  ⣠⡟  ⠹⣿⣿⣿⣷⣶⣿⣆⢿⣿⣿⡇⣿⣿⣿⠿⣿⣿⣿⣷⣄    ⠘⢿⣿⣿⣷⣶⣾⣧⢸⣿⣿⡇⢸⣿⣿⣿⣷⣶⣶⣾⣿⣿⣿⣿⡇⠈⢿⣿⣿⣿⣶⣶⣷⡀⣿⣿⣿⢸⣿⣿⣿⠿⣿⣿⣿⣷⣄ ⢻⣿⣿⣿⣶⣶⣿⡄⣿⣿⣿',
  '  ⠙⠷⣦⣭⣴⠾⠋    ⠈⠻⢿⣿⣿⣿⠿⢿⣿⣿⡇    ⠈⠻⣿⣿⣿⣿⣦⡀  ⠈⠛⠿⣿⣿⣿⡿⢿⣿⣿⡇ ⠹⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⡇  ⠙⠻⢿⣿⣿⣿⠿⣿⣿⣿     ⠈⠻⣿⣿⣿⣿⣆⠙⠻⢿⣿⣿⣿⠿⣿⣿⣿',
].join('\n');

export const WelcomeBanner: React.FC<WelcomeBannerProps> = ({
  theme = 'obsidian-amber',
  acpReady,
  acpError,
  agentVersion,
  tierName,
  cwd,
  isStandalone = false,
  configOptions,
  onPickFolder,
}) => {
  const isArasaka = theme === 'arasaka';
  const { tr } = useI18n();
  const stageDeck = isArasaka ? ARASAKA_WELCOME_STAGES : WELCOME_STAGES;
  const [stageIdx, setStageIdx] = useState(() => Math.floor(Math.random() * stageDeck.length));
  const [tick, setTick] = useState(0);
  const motionAllowed = useAmbientMotionAllowed();

  useEffect(() => {
    setStageIdx(isArasaka ? 0 : Math.floor(Math.random() * WELCOME_STAGES.length));
  }, [isArasaka]);

  useEffect(() => {
    if (!motionAllowed) return;

    const id = window.setInterval(() => {
      if (isAmbientMotionDisabled()) return;
      setTick((n) => (n + 1) % 10_000);
    }, 130);
    return () => window.clearInterval(id);
  }, [motionAllowed]);

  const activeStage = stageDeck[stageIdx % stageDeck.length] ?? stageDeck[0];
  const stageLines = useMemo(() => activeStage.render(tick), [activeStage, tick]);

  const modelOpt = configOptions.find((c) => c.id === 'model');
  const effortOpt = configOptions.find((c) => c.id === 'thought_level');
  const modeOpt = configOptions.find((c) => c.id === 'mode');

  const modelName =
    modelOpt?.options.find((o) => o.value === modelOpt.currentValue)?.name ||
    modelOpt?.currentValue ||
    'Gemini 4 Neon';
  const effortChoice = effortOpt?.options.find((o) => o.value === effortOpt.currentValue);
  const effortName = effortChoice?.name || effortOpt?.currentValue || 'High';
  const effortIdx = Math.max(0, effortOpt?.options.findIndex((o) => o.value === effortOpt.currentValue) ?? 2);
  const effortTier = effortIntensity(
    effortChoice ?? { value: effortName, name: effortName },
    effortIdx,
    Math.max(0, (effortOpt?.options.length ?? 1) - 1)
  );
  const effortColor =
    effortTier === 0
      ? 'var(--effort-0, var(--ansi-cyan))'
      : effortTier === 1
        ? 'var(--effort-1, var(--ansi-blue))'
        : effortTier === 2
          ? 'var(--effort-2, var(--ansi-orange))'
          : 'var(--effort-3, var(--ansi-red))';
  const modeName =
    modeOpt?.options.find((o) => o.value === modeOpt.currentValue)?.name ||
    modeOpt?.currentValue ||
    tr('Mode unavailable', '模式不可用');

  return (
    <section className="tui-welcome-box tty-entry" aria-label="Terminal session banner">
      <div className="welcome-ascii-row">
        <pre
          className={`ascii-logo-block${isArasaka ? ' arasaka-braille-logo' : ''}`}
          aria-hidden="true"
        >
          {isArasaka ? ARASAKA_BRAILLE_MARK : ASCII_MARK}
        </pre>

        <div className="welcome-meta-grid">
          <span className="meta-k">{tr('SESSION', '会话')}</span>
          <span className="meta-v" style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>
            <DecodeText
              text={isArasaka ? 'ARASAKA // MIKOSHI NEURAL INTERFACE' : 'ANTIGRAVITY INTERACTIVE TERMINAL'}
            />
          </span>

          <span className="meta-k">{tr('TRANSPORT', '连接')}</span>
          <span
            className="meta-v"
            style={{ color: acpReady ? 'var(--ansi-green)' : acpError ? 'var(--ansi-red)' : 'var(--fg-muted)' }}
          >
            {acpReady
              ? `● agy acp v${agentVersion || '1.5'}${tierName ? ` · ${tierName}` : ''}`
              : acpError || tr('connecting to local agy acp…', '正在连接本地 agy acp…')}
          </span>

          <span className="meta-k">{tr('WORKDIR', '目录')}</span>
          <span className="meta-v" style={{ color: 'var(--ansi-cyan)' }}>
            {isStandalone ? tr('standalone · isolated sandbox', '独立对话 · 隔离沙箱') : cwd}
          </span>

          <span className="meta-k">{tr('ENGINE', '引擎')}</span>
          <span className="meta-v">
            {modelName} <span style={{ color: effortColor }}>[{effortName.toLowerCase()}]</span> ·{' '}
            <span style={{ color: 'var(--active-mode-color)' }}>{modeName.toUpperCase()}</span>
          </span>
        </div>
      </div>

      <div className="welcome-actions">
        <button type="button" className="tty-action-secondary" onClick={onPickFolder}>
          <span>{tr('cd … PICK WORKSPACE', 'cd … 选择工作区')}</span>
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--fg-dim)', alignSelf: 'center' }}>
          {tr(
            '[Shift+Tab] mode · [/] cmds · [@] files · [^O] folds · [^R] diff',
            '[Shift+Tab] 模式 · [/] 命令 · [@] 文件 · [^O] 折叠 · [^R] 差异',
          )}
        </span>
      </div>

      <div className="welcome-stage" aria-hidden="true">
        <pre
          className="welcome-stage-canvas"
          onClick={() => setStageIdx((i) => (i + 1) % stageDeck.length)}
          title={tr('Click to cycle animation', '点击切换动效')}
        >
          {stageLines.map((line, rIdx) => (
            <span key={rIdx} className="welcome-stage-row">
              {line.segments.map((seg, sIdx) => (
                <span key={sIdx} data-tone={seg.tone}>
                  {seg.text}
                </span>
              ))}
              {rIdx < stageLines.length - 1 ? '\n' : ''}
            </span>
          ))}
        </pre>
        {isArasaka && (
          <div className="arasaka-stage-caption tabular">
            <span>
              {String((stageIdx % stageDeck.length) + 1).padStart(2, '0')}/
              {String(stageDeck.length).padStart(2, '0')} · {activeStage.id.replace(/-/g, ' ')}
            </span>
            <span>{tr('CLICK STAGE TO CYCLE', '点击切换舞台动效')}</span>
          </div>
        )}
      </div>
    </section>
  );
};
