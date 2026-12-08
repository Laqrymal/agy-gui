import React, { useEffect, useState } from 'react';
import type { InspectorTab, UsageInfo } from '../types/acp';

const BRAILLE_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const BLOSSOM_FRAMES = ['·', '✢', '✳', '∗', '✻', '✽', '✻', '∗', '✳', '✢'];
const WAVE_LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const DECODE_GLYPHS = '░▒▓█/─+:=*#';

export const BrailleSpinner: React.FC<{ className?: string }> = ({ className }) => {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setFrame((f) => (f + 1) % BRAILLE_FRAMES.length), 75);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className={className} aria-hidden="true">
      {BRAILLE_FRAMES[frame]}
    </span>
  );
};

export const BlossomSpinner: React.FC<{ className?: string }> = ({ className }) => {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setFrame((f) => (f + 1) % BLOSSOM_FRAMES.length), 280);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className={className || 'tty-blossom-spinner'} aria-hidden="true">
      {BLOSSOM_FRAMES[frame]}
    </span>
  );
};

export const ActivityWaveform: React.FC<{ active: boolean }> = ({ active }) => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 260);
    return () => window.clearInterval(id);
  }, [active]);

  const bars = active
    ? Array.from({ length: 8 }, (_, idx) => {
        const v = Math.abs(Math.sin(tick * 0.65 + idx * 0.95) * 0.65 + Math.cos(tick * 0.35 - idx * 0.5) * 0.35);
        const level = Math.min(WAVE_LEVELS.length - 1, Math.max(1, Math.floor(v * WAVE_LEVELS.length)));
        return WAVE_LEVELS[level];
      }).join('')
    : '▁▁▁▁▁▁▁▁';

  return (
    <span
      className="tmux-wave"
      style={{ opacity: active ? 1 : 0.35 }}
      title={active ? 'Agent stream active' : 'Idle'}
    >
      {bars}
    </span>
  );
};

export const TerminalShimmerText: React.FC<{ text: string }> = ({ text }) => {
  // Subtle character-cell luminance wave (pure foreground tone, no background box)
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    setCursor(0);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const span = text.length + 14; // calm rest between passes
    const id = window.setInterval(() => {
      setCursor((c) => (c + 1) % span);
    }, 115);
    return () => window.clearInterval(id);
  }, [text]);

  return (
    <span className="tty-shimmer-text" aria-label={text}>
      {Array.from(text).map((ch, idx) => {
        const dist = Math.abs(idx - cursor);
        const lvl = dist <= 1 ? '2' : dist <= 3 ? '1' : '0';
        return (
          <span key={idx} className="tty-shimmer-ch" data-lvl={lvl} aria-hidden="true">
            {ch}
          </span>
        );
      })}
    </span>
  );
};

export const DecodeText: React.FC<{ text: string; trigger?: number }> = ({ text, trigger = 0 }) => {
  const [rendered, setRendered] = useState(text);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setRendered(text);
      return;
    }

    let step = 0;
    const totalSteps = 6;
    const id = window.setInterval(() => {
      step++;
      if (step >= totalSteps) {
        setRendered(text);
        window.clearInterval(id);
        return;
      }
      const lockedCount = Math.floor((step / totalSteps) * text.length);
      const out = text
        .split('')
        .map((ch, idx) => {
          if (ch === ' ' || idx < lockedCount) return ch;
          return DECODE_GLYPHS[(idx * 7 + step * 3) % DECODE_GLYPHS.length];
        })
        .join('');
      setRendered(out);
    }, 34);

    return () => window.clearInterval(id);
  }, [text, trigger]);

  return <>{rendered}</>;
};

export function renderAsciiBar(pct: number, width = 12): string {
  const clamped = Math.min(100, Math.max(0, pct));
  const filled = clamped > 0 ? Math.max(1, Math.round((clamped / 100) * width)) : 0;
  return '▓'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

function formatClock(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

interface TmuxStatusBarProps {
  acpReady: boolean;
  isStreaming: boolean;
  inspectorTab: InspectorTab;
  crtEnabled: boolean;
  usage: UsageInfo;
  onSelectInspector: (tab: InspectorTab) => void;
  onToggleCrt: () => void;
}

export const TmuxStatusBar: React.FC<TmuxStatusBarProps> = ({
  acpReady,
  isStreaming,
  inspectorTab,
  crtEnabled,
  usage,
  onSelectInspector,
  onToggleCrt,
}) => {
  const [clock, setClock] = useState(() => formatClock(new Date()));

  useEffect(() => {
    const id = window.setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => window.clearInterval(id);
  }, []);

  const pct = usage.size > 0 ? Math.min(100, (usage.used / usage.size) * 100) : 0;

  return (
    <footer className="tmux-statusbar tabular" role="status" aria-label="Terminal status line">
      <div className="tmux-left">
        <span className="tmux-session-tag">
          [agy:0]
        </span>

        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === null}
          onClick={() => onSelectInspector(null)}
        >
          <span>0:stream{inspectorTab === null ? '*' : ''}</span>
        </button>
        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === 'scope'}
          onClick={() => onSelectInspector(inspectorTab === 'scope' ? null : 'scope')}
        >
          <span>1:scope{inspectorTab === 'scope' ? '*' : ''}</span>
        </button>
        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === 'diff'}
          onClick={() => onSelectInspector(inspectorTab === 'diff' ? null : 'diff')}
        >
          <span>2:diff{inspectorTab === 'diff' ? '*' : ''}</span>
        </button>
        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === 'context'}
          onClick={() => onSelectInspector(inspectorTab === 'context' ? null : 'context')}
        >
          <span>3:ctx{inspectorTab === 'context' ? '*' : ''}</span>
        </button>
        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === 'usage'}
          onClick={() => onSelectInspector(inspectorTab === 'usage' ? null : 'usage')}
        >
          <span>4:usage{inspectorTab === 'usage' ? '*' : ''}</span>
        </button>
        <button
          type="button"
          className="tmux-window-tab"
          data-active={inspectorTab === 'shortcuts'}
          onClick={() => onSelectInspector(inspectorTab === 'shortcuts' ? null : 'shortcuts')}
        >
          <span>5:keys{inspectorTab === 'shortcuts' ? '*' : ''}</span>
        </button>
      </div>

      <div className="tmux-right">
        <div className="tmux-cell">
          <ActivityWaveform active={isStreaming} />
          <span style={{ color: isStreaming ? 'var(--accent)' : 'var(--fg-dim)' }}>
            {isStreaming ? 'RUN' : 'IDLE'}
          </span>
        </div>

        <button
          type="button"
          className="tmux-cell"
          onClick={onToggleCrt}
          title="Toggle CRT phosphor scanlines & cell matrix (/crt)"
          style={{ color: crtEnabled ? 'var(--accent-bright)' : 'var(--fg-muted)' }}
        >
          <span>CRT:{crtEnabled ? 'ON' : 'OFF'}</span>
        </button>

        <button
          type="button"
          className="tmux-cell"
          onClick={() => onSelectInspector(inspectorTab === 'context' ? null : 'context')}
          title="Inspect context window allocation"
        >
          <span className="tmux-meter-blocks">[{renderAsciiBar(pct, 10)}]</span>
          <span>{pct.toFixed(1)}%</span>
        </button>

        <div className="tmux-cell" style={{ color: acpReady ? 'var(--ansi-green)' : 'var(--fg-dim)' }}>
          <span>{acpReady ? 'ACP:OK' : 'ACP:--'}</span>
        </div>

        <div className="tmux-cell" style={{ color: 'var(--fg-secondary)' }}>
          <span>{clock}</span>
        </div>
      </div>
    </footer>
  );
};
