import React, { useEffect, useMemo, useState } from 'react';
import { ARASAKA_WELCOME_STAGES } from '../data/arasakaWelcomeStages';
import { WELCOME_STAGES } from '../data/welcomeStages';
import type { ConfigOption, ThemeId } from '../types/acp';
import { DecodeText, isAmbientMotionDisabled, useAmbientMotionAllowed } from './TerminalWidgets';
import { effortIntensity } from './EffortSlider';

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
    'Mode unavailable';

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
          <span className="meta-k">SESSION</span>
          <span className="meta-v" style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>
            <DecodeText
              text={isArasaka ? 'ARASAKA // MIKOSHI NEURAL INTERFACE' : 'ANTIGRAVITY INTERACTIVE TERMINAL'}
            />
          </span>

          <span className="meta-k">TRANSPORT</span>
          <span
            className="meta-v"
            style={{ color: acpReady ? 'var(--ansi-green)' : acpError ? 'var(--ansi-red)' : 'var(--fg-muted)' }}
          >
            {acpReady
              ? `● agy acp v${agentVersion || '1.5'}${tierName ? ` · ${tierName}` : ''}`
              : acpError || 'connecting to local agy acp…'}
          </span>

          <span className="meta-k">WORKDIR</span>
          <span className="meta-v" style={{ color: 'var(--ansi-cyan)' }}>
            {isStandalone ? 'standalone · isolated sandbox' : cwd}
          </span>

          <span className="meta-k">ENGINE</span>
          <span className="meta-v">
            {modelName} <span style={{ color: effortColor }}>[{effortName.toLowerCase()}]</span> ·{' '}
            <span style={{ color: 'var(--active-mode-color)' }}>{modeName.toUpperCase()}</span>
          </span>
        </div>
      </div>

      <div className="welcome-actions">
        <button type="button" className="tty-action-secondary" onClick={onPickFolder}>
          <span>cd … PICK WORKSPACE</span>
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--fg-dim)', alignSelf: 'center' }}>
          [Shift+Tab] mode · [/] cmds · [@] files · [^O] folds · [^R] diff
        </span>
      </div>

      <div className="welcome-stage" aria-hidden="true">
        <pre
          className="welcome-stage-canvas"
          onClick={() => setStageIdx((i) => (i + 1) % stageDeck.length)}
          title="Click to cycle animation"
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
            <span>CLICK STAGE TO CYCLE</span>
          </div>
        )}
      </div>
    </section>
  );
};
