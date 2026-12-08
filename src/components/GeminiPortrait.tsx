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

export const GeminiPortrait = React.memo(function GeminiPortrait({ isStreaming }: { isStreaming: boolean }) {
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
