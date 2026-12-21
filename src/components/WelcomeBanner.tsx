import React, { useEffect, useMemo, useState } from 'react';
import { WELCOME_STAGES } from '../data/welcomeStages';
import type { ConfigOption } from '../types/acp';
import { DecodeText, isMotionDisabled, useMotionAllowed } from './TerminalWidgets';
import { effortIntensity } from './EffortSlider';

interface WelcomeBannerProps {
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

export const WelcomeBanner: React.FC<WelcomeBannerProps> = ({
  acpReady,
  acpError,
  agentVersion,
  tierName,
  cwd,
  isStandalone = false,
  configOptions,
  onPickFolder,
}) => {
  const [stageIdx, setStageIdx] = useState(() => Math.floor(Math.random() * WELCOME_STAGES.length));
  const [tick, setTick] = useState(0);
  const motionAllowed = useMotionAllowed();

  useEffect(() => {
    if (!motionAllowed) return;

    const id = window.setInterval(() => {
      if (isMotionDisabled()) return;
      setTick((n) => (n + 1) % 10_000);
    }, 130);
    return () => window.clearInterval(id);
  }, [motionAllowed]);

  const stageLines = useMemo(() => {
    const stage = WELCOME_STAGES[stageIdx] ?? WELCOME_STAGES[0];
    return stage.render(tick);
  }, [stageIdx, tick]);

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
        <pre className="ascii-logo-block" aria-hidden="true">
          {ASCII_MARK}
        </pre>

        <div className="welcome-meta-grid">
          <span className="meta-k">SESSION</span>
          <span className="meta-v" style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>
            <DecodeText text="ANTIGRAVITY INTERACTIVE TERMINAL" />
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
          onClick={() => setStageIdx((i) => (i + 1) % WELCOME_STAGES.length)}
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
      </div>
    </section>
  );
};
