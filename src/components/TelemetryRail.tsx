import React, { useMemo } from 'react';
import type { TokenRateMetrics } from '../hooks/useTokenRate';
import type { InspectorTab, QuotaUsageResponse, ThemeId, UsageInfo } from '../types/acp';
import { renderAsciiBar } from './TerminalWidgets';
import { useI18n } from '../i18n';

const BRAILLE_BIT: number[][] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

const GRAPH_COLS = 32;
const GRAPH_ROWS = 3;
const GRAPH_W = GRAPH_COLS * 2;
const GRAPH_H = GRAPH_ROWS * 4;

function renderBrailleSparkline(samples: number[]): string[] {
  const buf = new Uint8Array(GRAPH_COLS * GRAPH_ROWS);
  const maxVal = Math.max(20, ...samples);

  for (let x = 0; x < GRAPH_W; x++) {
    const val = samples[x] ?? 0;
    if (val <= 0) {
      // Subtle 1-dot baseline floor along bottom row
      buf[(GRAPH_ROWS - 1) * GRAPH_COLS + (x >> 1)] |= BRAILLE_BIT[3][x & 1];
      continue;
    }
    const norm = Math.min(1, Math.max(0, val / maxVal));
    const topY = Math.round((1 - norm) * (GRAPH_H - 1));
    for (let y = topY; y < GRAPH_H; y++) {
      buf[(y >> 2) * GRAPH_COLS + (x >> 1)] |= BRAILLE_BIT[y & 3][x & 1];
    }
  }

  const lines: string[] = [];
  for (let r = 0; r < GRAPH_ROWS; r++) {
    let row = '';
    const offset = r * GRAPH_COLS;
    for (let c = 0; c < GRAPH_COLS; c++) {
      const bits = buf[offset + c];
      // Use U+2800 (Braille Pattern Blank) for empty cells so every column
      // shares the exact Braille glyph advance width across fallback fonts.
      row += String.fromCharCode(0x2800 + bits);
    }
    lines.push(row);
  }
  return lines;
}

function formatCompactTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

interface TelemetryRailProps {
  theme?: ThemeId;
  isStreaming: boolean;
  usage: UsageInfo;
  quotaData: QuotaUsageResponse | null;
  quotaRefreshing?: boolean;
  tokenRate: TokenRateMetrics;
  onJumpTab: (tab: Exclude<InspectorTab, null>) => void;
  onRunCompact?: () => void;
  onRefreshQuota?: () => void;
}

function quotaBarColor(pct: number): string {
  if (pct <= 15) return 'var(--ansi-red)';
  if (pct <= 40) return 'var(--ansi-yellow)';
  return 'var(--ansi-green)';
}

function buildQuotaTitle(label: string, pct: number | null, resetTime?: string, fetchedAt?: string): string {
  if (pct === null) return `${label} quota — syncing…`;
  const parts = [`${label}: ${pct.toFixed(1)}% remaining`];
  if (resetTime) {
    const resetDate = new Date(resetTime);
    if (!Number.isNaN(resetDate.getTime()) && resetDate.getFullYear() > 1971) {
      parts.push(`resets ${resetDate.toLocaleString()}`);
    }
  }
  if (fetchedAt) {
    const fetchedDate = new Date(fetchedAt);
    if (!Number.isNaN(fetchedDate.getTime())) {
      parts.push(`updated ${fetchedDate.toLocaleTimeString()}`);
    }
  }
  return parts.join(' · ');
}

export const TelemetryRail: React.FC<TelemetryRailProps> = ({
  theme = 'obsidian-amber',
  isStreaming,
  usage,
  quotaData,
  quotaRefreshing = false,
  tokenRate,
  onJumpTab,
  onRunCompact,
  onRefreshQuota,
}) => {
  const { tr } = useI18n();
  const graphLines = useMemo(
    () => renderBrailleSparkline(tokenRate.samples),
    [tokenRate.samples]
  );

  const ctxPct = usage.size > 0 ? Math.min(100, (usage.used / usage.size) * 100) : 0;
  const isCompacting = Boolean(usage.compacting);
  const isCompacted = !isCompacting && Boolean(usage.compacted);
  const prevCtxPct =
    usage.previousUsed && (usage.previousSize || usage.size) > 0
      ? Math.min(100, (usage.previousUsed / (usage.previousSize || usage.size)) * 100)
      : null;
  const ctxTitle = isCompacting
    ? 'Compacting conversation context into a checkpoint…'
    : isCompacted
      ? `Context compacted${prevCtxPct !== null ? ` (was ${prevCtxPct.toFixed(1)}% · ${usage.previousUsed?.toLocaleString()} tok)` : ''}. Exact usage updates on your next message.`
      : `Context window: ${usage.used.toLocaleString()} / ${usage.size.toLocaleString()} tokens (${ctxPct.toFixed(1)}%)`;
  const geminiGroup = quotaData?.groups?.find((g) => g.name.toLowerCase().includes('gemini'));
  const bucket5h = geminiGroup?.buckets?.find((b) => b.window === '5h');
  const bucketWk = geminiGroup?.buckets?.find((b) => b.window === 'weekly');
  const pct5h = bucket5h ? Math.max(0, Math.min(100, bucket5h.remaining_fraction * 100)) : null;
  const pctWk = bucketWk ? Math.max(0, Math.min(100, bucketWk.remaining_fraction * 100)) : null;
  const showQuotaPlaceholders = !quotaData || quotaRefreshing;

  const isGenerating = tokenRate.phase === 'think' || tokenRate.phase === 'output';
  const rateText = tokenRate.avgTps.toFixed(1);

  if (theme === 'arasaka') {
    return (
      <div className="telemetry-minimal tabular">
        <div className="telemetry-section">
          <button
            type="button"
            className="arasaka-gauge-btn"
            data-meter="ctx"
            data-compacting={isCompacting ? 'true' : undefined}
            data-compacted={isCompacted ? 'true' : undefined}
            title={ctxTitle}
            onClick={() => onJumpTab('context')}
          >
            <span className="arasaka-gauge-top">
              <span className="arasaka-gauge-k">{tr('CONTEXT', '上下文')}</span>
              <span
                className="arasaka-gauge-v"
                data-tone={isCompacted ? 'green' : ctxPct >= 75 ? 'red' : undefined}
              >
                {isCompacting ? 'CMP…' : isCompacted ? 'READY' : `${ctxPct.toFixed(1)}%`}
              </span>
            </span>
            <span className="arasaka-gauge-track" aria-hidden="true">
              <span
                className="arasaka-gauge-fill"
                data-tone={isCompacted ? 'green' : ctxPct >= 75 ? 'red' : undefined}
                style={{ width: `${isCompacting ? 100 : isCompacted ? 8 : Math.max(2, ctxPct)}%` }}
              />
            </span>
          </button>

          {(pct5h !== null || showQuotaPlaceholders) && (
            <button
              type="button"
              className="arasaka-gauge-btn"
              data-quota-bucket="5h"
              data-refreshing={quotaRefreshing ? 'true' : undefined}
              data-loading={pct5h === null ? 'true' : undefined}
              title={buildQuotaTitle('5h limit', pct5h, bucket5h?.reset_time, quotaData?.fetchedAt)}
              onClick={() => onJumpTab('usage')}
            >
              <span className="arasaka-gauge-top">
                <span className="arasaka-gauge-k">{tr('5H QUOTA', '5小时配额')}</span>
                <span className="arasaka-gauge-v" data-tone="red">
                  {pct5h !== null ? `${pct5h.toFixed(0)}%` : '--%'}
                </span>
              </span>
              <span className="arasaka-gauge-track" aria-hidden="true">
                <span
                  className="arasaka-gauge-fill"
                  data-tone="red"
                  style={{ width: `${pct5h ?? 0}%` }}
                />
              </span>
            </button>
          )}

          {(pctWk !== null || showQuotaPlaceholders) && (
            <button
              type="button"
              className="arasaka-gauge-btn"
              data-quota-bucket="weekly"
              data-refreshing={quotaRefreshing ? 'true' : undefined}
              data-loading={pctWk === null ? 'true' : undefined}
              title={buildQuotaTitle('Weekly limit', pctWk, bucketWk?.reset_time, quotaData?.fetchedAt)}
              onClick={() => onJumpTab('usage')}
            >
              <span className="arasaka-gauge-top">
                <span className="arasaka-gauge-k">{tr('WEEKLY', '每周配额')}</span>
                <span className="arasaka-gauge-v">
                  {pctWk !== null ? `${pctWk.toFixed(0)}%` : '--%'}
                </span>
              </span>
              <span className="arasaka-gauge-track" aria-hidden="true">
                <span
                  className="arasaka-gauge-fill"
                  style={{ width: `${pctWk ?? 0}%` }}
                />
              </span>
            </button>
          )}
        </div>

        <div
          className="tps-monitor"
          data-phase={tokenRate.phase}
          aria-label={`Token throughput ${rateText} tokens per second`}
        >
          <div className="tps-monitor-head">
            <span className="tps-phase-tag">
              <span className="tps-led" data-phase={tokenRate.phase} />
              <span>{tr('THROUGHPUT', '吞吐速率')}</span>
            </span>
            <span className="tps-readout" data-active={isGenerating}>
              <span className="tps-readout-val">{rateText}</span>
              <span className="tps-readout-unit">T/S</span>
            </span>
          </div>

          <pre
            className="btop-graph-open"
            data-active={isStreaming && isGenerating}
            aria-hidden="true"
          >
            {graphLines.join('\n')}
          </pre>

          <div className="tps-monitor-stats">
            {tokenRate.turnTokens > 0 || isStreaming ? (
              <>
                <span>{tr('PEAK', '峰值')} {Math.round(tokenRate.peakTps)}</span>
                <span>{formatCompactTokens(tokenRate.turnTokens)} TOK</span>
              </>
            ) : (
              <>
                <span>{tr('PEAK', '峰值')} 0</span>
                <span>0 TOK</span>
              </>
            )}
          </div>
        </div>

        <div className="arasaka-right-foot">
          <button
            type="button"
            className="arasaka-right-foot-btn"
            onClick={() => (onRunCompact ? onRunCompact() : onJumpTab('context'))}
            title={tr('Compact conversation context (/compact)', '压缩对话上下文 (/compact)')}
          >
            {tr('COMPACT', '压缩')} <em>/CTX</em>
          </button>
          <button
            type="button"
            className="arasaka-right-foot-btn"
            onClick={() => (onRefreshQuota ? onRefreshQuota() : onJumpTab('usage'))}
            title={tr('Refresh account quota', '刷新账户配额')}
          >
            {tr('QUOTA', '配额')} ↻
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="telemetry-minimal tabular">
      <div className="telemetry-section">
        <button
          type="button"
          className="mini-meter-line"
          data-meter="ctx"
          data-compacting={isCompacting ? 'true' : undefined}
          data-compacted={isCompacted ? 'true' : undefined}
          title={ctxTitle}
          onClick={() => onJumpTab('context')}
        >
          <span className="mini-meter-k">ctx</span>
          <span
            className="mini-meter-bar"
            style={{
              color: isCompacted
                ? 'var(--ansi-green)'
                : 'var(--ansi-cyan)',
            }}
          >
            [
            {isCompacting
              ? '≈≈≈≈≈≈≈≈≈≈≈≈≈≈≈≈'
              : isCompacted
                ? '················'
                : renderAsciiBar(ctxPct, 16)}
            ]
          </span>
          <span className="mini-meter-v">
            {isCompacting ? 'cmp…' : isCompacted ? 'ready' : `${ctxPct.toFixed(1)}%`}
          </span>
        </button>

        {(pct5h !== null || showQuotaPlaceholders) && (
          <button
            type="button"
            className="mini-meter-line"
            data-quota-bucket="5h"
            data-refreshing={quotaRefreshing ? 'true' : undefined}
            data-loading={pct5h === null ? 'true' : undefined}
            title={buildQuotaTitle('5h limit', pct5h, bucket5h?.reset_time, quotaData?.fetchedAt)}
            onClick={() => onJumpTab('usage')}
          >
            <span className="mini-meter-k">5h</span>
            <span
              className="mini-meter-bar"
              style={{ color: pct5h !== null ? quotaBarColor(pct5h) : 'var(--fg-dim)' }}
            >
              [{renderAsciiBar(pct5h ?? 0, 16)}]
            </span>
            <span className="mini-meter-v">{pct5h !== null ? `${pct5h.toFixed(0)}%` : '--%'}</span>
          </button>
        )}

        {(pctWk !== null || showQuotaPlaceholders) && (
          <button
            type="button"
            className="mini-meter-line"
            data-quota-bucket="weekly"
            data-refreshing={quotaRefreshing ? 'true' : undefined}
            data-loading={pctWk === null ? 'true' : undefined}
            title={buildQuotaTitle('Weekly limit', pctWk, bucketWk?.reset_time, quotaData?.fetchedAt)}
            onClick={() => onJumpTab('usage')}
          >
            <span className="mini-meter-k">wk</span>
            <span
              className="mini-meter-bar"
              style={{ color: pctWk !== null ? quotaBarColor(pctWk) : 'var(--fg-dim)' }}
            >
              [{renderAsciiBar(pctWk ?? 0, 16)}]
            </span>
            <span className="mini-meter-v">{pctWk !== null ? `${pctWk.toFixed(0)}%` : '--%'}</span>
          </button>
        )}
      </div>

      {/* Bottom-right live Tokens-Per-Second monitor */}
      <div
        className="tps-monitor"
        data-phase={tokenRate.phase}
        aria-label={`Token throughput ${rateText} tokens per second`}
      >
        <div className="tps-monitor-head">
          <span className="tps-phase-tag">
            <span className="tps-led" data-phase={tokenRate.phase} />
            <span>
              {tokenRate.phase === 'idle'
                ? tr('idle', '空闲')
                : tokenRate.phase === 'think'
                  ? tr('think', '思考')
                  : tokenRate.phase === 'output'
                    ? tr('output', '输出')
                    : tokenRate.phase}
            </span>
          </span>
          <span className="tps-readout" data-active={isGenerating}>
            <span className="tps-readout-val">{rateText}</span>
            <span className="tps-readout-unit">tok/s</span>
          </span>
        </div>

        <pre
          className="btop-graph-open"
          data-active={isStreaming && isGenerating}
          aria-hidden="true"
        >
          {graphLines.join('\n')}
        </pre>

        <div className="tps-monitor-stats">
          {tokenRate.turnTokens > 0 || isStreaming ? (
            <>
              <span>
                {tr('live', '实时')} {tokenRate.currentTps.toFixed(1)} · {tr('peak', '峰值')} {Math.round(tokenRate.peakTps)}
              </span>
              <span>{formatCompactTokens(tokenRate.turnTokens)} tok</span>
            </>
          ) : (
            <>
              <span>{tr('live', '实时')} 0.0 · {tr('peak', '峰值')} 0</span>
              <span>0 tok</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
