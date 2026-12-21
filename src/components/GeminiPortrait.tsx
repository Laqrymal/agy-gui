import React, { useCallback, useEffect, useRef, useState } from 'react';
import portrait from '../data/geminiPortrait.json';

// Dot contours of ZipZipPipe's Gemini, plate 5 of AI娘化:
// https://www.pixiv.net/artworks/148186519
// The drawing is a printable ASCII map. The marks distinguish stroke weights;
// every plotted point is typeset as a period on the same transparent grid.
const inks = [
  ['.', 'faint'], [':', 'line'], ['+', 'bright'], ['~', 'iris'], ['*', 'star'],
] as const;

function splitInks(rows: string[], x = 0, y = 0) {
  return inks.flatMap(([mark, tone]) => {
    const lines = rows.map(row => Array.from(row, cell => cell === mark ? '.' : ' ').join('').trimEnd());
    const last = lines.findLastIndex(Boolean);
    if (last < 0) return [];
    const text = '\n'.repeat(y) + lines.slice(0, last + 1)
      .map(line => line && ' '.repeat(x) + line).join('\n');
    return [<span key={tone} className={'gemini-ink gemini-ink-' + tone}>{text}</span>];
  });
}

// Separating the eyes from the face lets a blink replace the open contours
// without filling a rectangle behind them. No drawing work runs per frame.
const contours = splitInks(portrait.body);
const curl = splitInks(portrait.curl.rows, portrait.curl.x, portrait.curl.y);
const eyes = portrait.eyes.map(eye => ({
  open: splitInks(eye.open, eye.x, eye.y),
  closed: splitInks(eye.closed, eye.x, eye.y),
}));
const gridSize = { '--print-cols': portrait.columns, '--print-rows': portrait.rows } as React.CSSProperties;

// Precomputed perimeter degree ticks for the ARASAKA Mon + Broken Arcs backdrop.
const ARASAKA_BACKDROP_TICKS = (() => {
  const lines: Array<{ key: number; x1: string; y1: string; x2: string; y2: string }> = [];
  for (let i = 0; i < 48; i++) {
    if (!((i >= 30 && i <= 40) || (i >= 6 && i <= 16))) continue;
    const angle = (i / 48) * Math.PI * 2;
    lines.push({
      key: i,
      x1: (120 + Math.cos(angle) * 102).toFixed(2),
      y1: (120 + Math.sin(angle) * 102).toFixed(2),
      x2: (120 + Math.cos(angle) * 107).toFixed(2),
      y2: (120 + Math.sin(angle) * 107).toFixed(2),
    });
  }
  return lines;
})();

export const GeminiPortrait = React.memo(function GeminiPortrait({
  isStreaming,
  theme,
}: {
  isStreaming: boolean;
  theme?: string;
}) {
  const [happy, setHappy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const wasStreaming = useRef(isStreaming);
  const pet = useCallback(() => {
    window.clearTimeout(timer.current);
    setHappy(true);
    timer.current = window.setTimeout(() => setHappy(false), 1800);
  }, []);

  useEffect(() => {
    if (wasStreaming.current && !isStreaming) pet();
    wasStreaming.current = isStreaming;
  }, [isStreaming, pet]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <section className="gemini-portrait-zone" aria-label="Gemini-chan ASCII portrait">
      {theme === 'arasaka' && (
        <svg
          className="arasaka-gemini-backdrop"
          data-streaming={isStreaming}
          data-happy={happy}
          viewBox="0 0 240 240"
          fill="none"
          aria-hidden="true"
        >
          <g className="arasaka-backdrop-arcs">
            <path
              d="M40 72 A96 96 0 0 1 168 36"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeOpacity="0.86"
            />
            <path
              d="M200 168 A96 96 0 0 1 72 204"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeOpacity="0.86"
            />
            <path
              d="M27 104 A94 94 0 0 0 46 176"
              stroke="#d4d4d4"
              strokeWidth="0.7"
              strokeOpacity="0.3"
              strokeDasharray="3 5"
            />
            <path
              d="M213 136 A94 94 0 0 0 194 64"
              stroke="#d4d4d4"
              strokeWidth="0.7"
              strokeOpacity="0.3"
              strokeDasharray="3 5"
            />
            <g stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.58">
              {ARASAKA_BACKDROP_TICKS.map((tick) => (
                <line key={tick.key} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} />
              ))}
            </g>
            <g stroke="currentColor" strokeWidth="1.15" strokeOpacity="0.82">
              <line x1="120" y1="12" x2="120" y2="21" />
              <line x1="120" y1="219" x2="120" y2="228" />
              <line x1="12" y1="120" x2="21" y2="120" />
              <line x1="219" y1="120" x2="228" y2="120" />
            </g>
          </g>
          <g className="arasaka-backdrop-mon" stroke="currentColor" strokeWidth="1.25">
            <circle cx="120" cy="60" r="14.5" fill="currentColor" fillOpacity="0.05" />
            <circle cx="83" cy="94" r="13" fill="currentColor" fillOpacity="0.05" />
            <circle cx="157" cy="94" r="13" fill="currentColor" fillOpacity="0.05" />
            <path
              d="M120 75 V184 M120 123 L94 103 M120 123 L146 103 M90 184 H150"
              strokeLinecap="square"
            />
          </g>
        </svg>
      )}
      <button type="button" className="gemini-portrait-btn" onClick={pet}
        data-streaming={isStreaming} data-happy={happy} aria-label="Pet Gemini">
        <span className="gemini-print" aria-hidden="true" style={gridSize}>
          {contours}
          <span className="gemini-curl">{curl}</span>
          {eyes.map((eye, i) => (
            <span key={i} className={i === 0 ? 'gemini-eye-near' : undefined}>
              <span className="gemini-eye-open">{eye.open}</span>
              <span className={'gemini-lid' + (i === 0 ? ' gemini-wink' : '')}>{eye.closed}</span>
            </span>
          ))}
        </span>
      </button>
    </section>
  );
});
