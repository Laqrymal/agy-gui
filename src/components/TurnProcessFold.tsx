import React, { useEffect, useRef, useState } from 'react';
import type { TurnProcessSummary } from '../data/turnFold';
import { useI18n } from '../i18n';
import { FoldBody } from './FoldBody';

interface TurnProcessFoldProps {
  summary: TurnProcessSummary;
  animateAutoFold: boolean;
  globalExpanded: boolean | null;
  children: React.ReactNode;
}

function formatDuration(ms?: number): string | null {
  if (ms === undefined || !Number.isFinite(ms) || ms < 10) return null;
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

function formatToolPreview(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} +${names.length - 3}`;
}

export const TurnProcessFold = React.memo(({
  summary,
  animateAutoFold,
  globalExpanded,
  children,
}: TurnProcessFoldProps) => {
  const { tr } = useI18n();
  const [open, setOpen] = useState(animateAutoFold);
  const previousGlobalExpanded = useRef(globalExpanded);
  const autoFoldFrame = useRef<number | null>(null);

  useEffect(() => {
    if (!animateAutoFold) return;
    // Let the first frame paint expanded, then trigger the stepped collapse
    // animation right after generation finishes.
    autoFoldFrame.current = window.requestAnimationFrame(() => {
      autoFoldFrame.current = null;
      setOpen(false);
    });
    return () => {
      if (autoFoldFrame.current !== null) {
        window.cancelAnimationFrame(autoFoldFrame.current);
        autoFoldFrame.current = null;
      }
    };
    // Only animate once when this turn finishes live generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (globalExpanded !== previousGlobalExpanded.current && globalExpanded !== null) {
      if (autoFoldFrame.current !== null) {
        window.cancelAnimationFrame(autoFoldFrame.current);
        autoFoldFrame.current = null;
      }
      setOpen(globalExpanded);
    }
    previousGlobalExpanded.current = globalExpanded;
  }, [globalExpanded]);

  const handleToggle = () => {
    if (autoFoldFrame.current !== null) {
      window.cancelAnimationFrame(autoFoldFrame.current);
      autoFoldFrame.current = null;
    }
    setOpen((v) => !v);
  };

  const parts: Array<{ key: string; text: string; tone?: 'primary' | 'muted' }> = [];

  if (summary.toolCount > 0) {
    parts.push({
      key: 'tools',
      text: tr(
        `${summary.toolCount} ${summary.toolCount === 1 ? 'tool' : 'tools'}`,
        `${summary.toolCount} 次工具调用`,
      ),
      tone: 'primary',
    });
  }
  if (summary.thoughtCount > 0) {
    parts.push({
      key: 'thoughts',
      text: tr(
        `${summary.thoughtCount} ${summary.thoughtCount === 1 ? 'thought' : 'thoughts'}`,
        `${summary.thoughtCount} 段思考`,
      ),
      tone: parts.length === 0 ? 'primary' : 'muted',
    });
  }
  if (summary.assistantStepCount > 0) {
    parts.push({
      key: 'updates',
      text: tr(
        `${summary.assistantStepCount} ${summary.assistantStepCount === 1 ? 'update' : 'updates'}`,
        `${summary.assistantStepCount} 条进度`,
      ),
      tone: parts.length === 0 ? 'primary' : 'muted',
    });
  }
  if (summary.planCount > 0) {
    const planLabel =
      summary.planTotal !== undefined
        ? tr(`plan (${summary.planDone ?? 0}/${summary.planTotal})`, `计划 (${summary.planDone ?? 0}/${summary.planTotal})`)
        : tr('plan', '计划');
    parts.push({
      key: 'plan',
      text: planLabel,
      tone: parts.length === 0 ? 'primary' : 'muted',
    });
  }
  if (summary.permissionCount > 0) {
    parts.push({
      key: 'permissions',
      text: tr(
        `${summary.permissionCount} ${summary.permissionCount === 1 ? 'approval' : 'approvals'}`,
        `${summary.permissionCount} 次授权`,
      ),
      tone: parts.length === 0 ? 'primary' : 'muted',
    });
  }
  if (parts.length === 0) {
    const fallbackCount = summary.imageCount + summary.otherCount;
    parts.push({
      key: 'steps',
      text: tr(
        `${fallbackCount} ${fallbackCount === 1 ? 'step' : 'steps'}`,
        `${fallbackCount} 个步骤`,
      ),
      tone: 'primary',
    });
  }

  const toolPreview = formatToolPreview(summary.toolNames);
  const durationLabel = formatDuration(summary.durationMs);
  const ariaSummary = [
    ...parts.map((p) => p.text),
    ...(toolPreview ? [toolPreview] : []),
  ].join(' · ');

  return (
    <div className="tui-turn-process tty-entry" data-open={open}>
      <button
        type="button"
        className="turn-process-toggle"
        onClick={handleToggle}
        aria-expanded={open}
        aria-label={`${open ? 'Collapse' : 'Expand'} turn activity: ${ariaSummary}`}
      >
        <span className="turn-process-chevron" data-open={open} aria-hidden="true">
          ▸
        </span>

        {summary.toolCount > 0 && (
          <span
            className="turn-process-dot"
            data-failed={summary.failedToolCount > 0 || undefined}
            aria-hidden="true"
          >
            ●
          </span>
        )}

        <span className="turn-process-summary">
          {parts.map((part, idx) => (
            <React.Fragment key={part.key}>
              {idx > 0 && <span className="turn-process-sep" aria-hidden="true">·</span>}
              <span className="turn-process-part" data-tone={part.tone ?? 'muted'}>
                {part.text}
              </span>
            </React.Fragment>
          ))}
          {toolPreview && (
            <span className="turn-process-tools" title={summary.toolNames.join(', ')}>
              ({toolPreview})
            </span>
          )}
        </span>

        <span className="turn-process-meta tabular">
          {durationLabel && <span>[{durationLabel}]</span>}
          <span className="turn-process-tag">{open ? '[-]' : '[+]'}</span>
        </span>
      </button>

      <FoldBody open={open}>
        <div className="turn-process-body-wrap">
          <div className="turn-process-rail" aria-hidden="true" />
          <div className="turn-process-items">{children}</div>
        </div>
      </FoldBody>
    </div>
  );
});
