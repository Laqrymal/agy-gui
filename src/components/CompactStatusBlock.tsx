import React, { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import type { CompactEntryData } from '../types/acp';
import { TerminalShimmerText } from './TerminalWidgets';

interface CompactStatusBlockProps {
  compact: CompactEntryData;
}

function formatTokensShort(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}k`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(2)}k`;
  return String(Math.round(tokens));
}

function formatPct(used: number, size: number): string {
  const pct = size > 0 ? Math.min(100, (used / size) * 100) : 0;
  return `${pct.toFixed(1)}%`;
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  return sec >= 60 ? `${Math.floor(sec / 60)}m ${(sec % 60).toFixed(0)}s` : `${sec.toFixed(1)}s`;
}

const CompactRunningIcon: React.FC = () => (
  <svg
    className="compact-icon compact-icon-running"
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <path
      className="compact-chevron-l"
      d="M2.2 4.2L4.8 7L2.2 9.8"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      className="compact-chevron-r"
      d="M11.8 4.2L9.2 7L11.8 9.8"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <line
      className="compact-center-seam"
      x1="7"
      y1="2.5"
      x2="7"
      y2="11.5"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

const CompactDoneIcon: React.FC = () => (
  <svg
    className="compact-icon"
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="1.75"
      y="2.25"
      width="10.5"
      height="9.5"
      rx="1.5"
      stroke="currentColor"
      strokeWidth="1.35"
    />
    <path
      d="M4.4 7.1L6.2 8.9L9.6 5.2"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const CompactCancelledIcon: React.FC = () => (
  <svg
    className="compact-icon"
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.35" />
    <path d="M4.4 9.6L9.6 4.4" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
  </svg>
);

const CompactErrorIcon: React.FC = () => (
  <svg
    className="compact-icon"
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M4.2 4.2L9.8 9.8M9.8 4.2L4.2 9.8"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
    />
  </svg>
);

const CompactArrowIcon: React.FC = () => (
  <svg
    className="compact-arrow"
    width="12"
    height="10"
    viewBox="0 0 12 10"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M1.5 5H10.2M7.2 2.2L10.3 5L7.2 7.8"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const CompactStatusBlock: React.FC<CompactStatusBlockProps> = React.memo(({ compact }) => {
  const { tr } = useI18n();
  const isRunning = compact.status === 'running';
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [isRunning, compact.startedAt]);

  const elapsedMs = isRunning
    ? Math.max(0, now - compact.startedAt)
    : compact.completedAt !== undefined
      ? Math.max(0, compact.completedAt - compact.startedAt)
      : 0;

  const beforeSize = compact.beforeSize || 1_048_576;
  const afterSize = compact.afterSize || beforeSize;
  const hasBefore = typeof compact.beforeUsed === 'number' && compact.beforeUsed > 0;
  const hasAfter = typeof compact.afterUsed === 'number';
  const reductionPct =
    hasBefore && hasAfter && compact.beforeUsed! > compact.afterUsed!
      ? Math.round(((compact.beforeUsed! - compact.afterUsed!) / compact.beforeUsed!) * 100)
      : null;

  const runningStage =
    elapsedMs < 2500
      ? tr('reading conversation history…', '正在读取对话历史…')
      : elapsedMs < 9000
        ? tr('summarizing context into checkpoint…', '正在总结上下文为检查点…')
        : tr('finalizing compacted checkpoint…', '正在完成压缩检查点…');

  return (
    <div
      className="compact-block tty-entry"
      data-status={compact.status}
      data-measured={hasAfter ? 'true' : undefined}
      role="status"
      aria-live={isRunning ? 'polite' : 'off'}
    >
      <div className="compact-head">
        <div className="compact-lead">
          {compact.status === 'running' && <CompactRunningIcon />}
          {compact.status === 'completed' && <CompactDoneIcon />}
          {compact.status === 'cancelled' && <CompactCancelledIcon />}
          {compact.status === 'error' && <CompactErrorIcon />}

          {isRunning ? (
            <span className="compact-title">
              <TerminalShimmerText text={tr('Compacting context', '正在压缩上下文')} />
            </span>
          ) : (
            <span className="compact-title">
              {compact.status === 'completed'
                ? tr('Context compacted', '上下文已压缩')
                : compact.status === 'cancelled'
                  ? tr('Compaction cancelled', '已取消压缩')
                  : tr('Compaction failed', '上下文压缩失败')}
            </span>
          )}

          {compact.status === 'completed' && (
            <span className="compact-metrics tabular">
              {hasBefore && hasAfter ? (
                <>
                  <span className="compact-before">
                    {formatTokensShort(compact.beforeUsed!)} ({formatPct(compact.beforeUsed!, beforeSize)})
                  </span>
                  <CompactArrowIcon />
                  <span className="compact-after">
                    {formatTokensShort(compact.afterUsed!)} ({formatPct(compact.afterUsed!, afterSize)})
                  </span>
                  {reductionPct !== null && reductionPct > 0 && (
                    <span className="compact-delta">−{reductionPct}%</span>
                  )}
                </>
              ) : hasBefore ? (
                <>
                  <span className="compact-before">
                    {formatTokensShort(compact.beforeUsed!)} ({formatPct(compact.beforeUsed!, beforeSize)})
                  </span>
                  <CompactArrowIcon />
                  <span className="compact-ready-tag">{tr('checkpoint ready', '检查点就绪')}</span>
                </>
              ) : hasAfter ? (
                <span className="compact-after">
                  {formatTokensShort(compact.afterUsed!)} ({formatPct(compact.afterUsed!, afterSize)})
                </span>
              ) : (
                <span className="compact-ready-tag">{tr('checkpoint saved', '检查点已保存')}</span>
              )}
            </span>
          )}
        </div>

        <div className="compact-meta tabular">
          {isRunning ? (
            <span>{formatDuration(elapsedMs)} · {tr('esc to interrupt', '按 Esc 中断')}</span>
          ) : (
            <>
              {!compact.replayed && elapsedMs > 0 && <span>{formatDuration(elapsedMs)}</span>}
              {!compact.replayed && elapsedMs > 0 && compact.summaryTokens ? (
                <span className="compact-sub-sep" aria-hidden="true">·</span>
              ) : null}
              {compact.summaryTokens ? (
                <span className="compact-summary-tok">
                  {formatTokensShort(compact.summaryTokens)} {tr('summary', '摘要')}
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>

      {isRunning && (
        <>
          <div className="compact-rail" aria-hidden="true">
            <div className="compact-track">
              <span className="compact-beam compact-beam-left" />
              <span className="compact-beam compact-beam-right" />
              <span className="compact-seam" />
            </div>
          </div>
          <div className="compact-sub tabular">
            {hasBefore ? (
              <>
                <span className="compact-sub-metric">
                  {formatTokensShort(compact.beforeUsed!)} / {formatTokensShort(beforeSize)} (
                  {formatPct(compact.beforeUsed!, beforeSize)})
                </span>
                <span className="compact-sub-sep" aria-hidden="true">·</span>
                <span>{runningStage}</span>
              </>
            ) : (
              <span>{runningStage}</span>
            )}
          </div>
        </>
      )}

      {compact.status === 'completed' && !hasAfter && !compact.replayed && (
        <div className="compact-sub">
          Exact new context size updates on your next message.
        </div>
      )}

      {(compact.status === 'cancelled' || compact.status === 'error') && compact.detail && (
        <div className="compact-sub">{compact.detail}</div>
      )}
    </div>
  );
});
