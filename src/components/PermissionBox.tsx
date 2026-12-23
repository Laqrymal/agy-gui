import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { PermissionRequest } from '../types/acp';

interface PermissionBoxProps {
  permission: PermissionRequest;
  onRespond: (requestId: string, optionId: string) => void;
  isActive: boolean;
}

export const PermissionBox: React.FC<PermissionBoxProps> = ({
  permission,
  onRespond,
  isActive,
}) => {
  const { tr } = useI18n();
  const [focusedIdx, setFocusedIdx] = useState(0);
  const resolved = Boolean(permission.resolved);
  const prevResolvedRef = useRef(resolved);
  const [justResolved, setJustResolved] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);

  useEffect(() => {
    submittedRef.current = false;
    setSubmitted(false);
  }, [permission.requestId]);

  const submitOption = useCallback(
    (optionId: string) => {
      if (resolved || submittedRef.current) return;
      submittedRef.current = true;
      setSubmitted(true);
      onRespond(permission.requestId, optionId);
    },
    [resolved, onRespond, permission.requestId]
  );

  useEffect(() => {
    const wasResolved = prevResolvedRef.current;
    prevResolvedRef.current = resolved;
    if (!wasResolved && resolved) {
      setJustResolved(true);
      const timer = window.setTimeout(() => setJustResolved(false), 320);
      return () => window.clearTimeout(timer);
    }
  }, [resolved]);

  useEffect(() => {
    if (!isActive || resolved || submitted) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (submittedRef.current) return;
      const isEditing = (el: EventTarget | null) =>
        el instanceof HTMLElement && (el.isContentEditable || !!el.closest('input, textarea, select'));
      if (e.defaultPrevented || e.repeat || e.isComposing || !permission.options.length ||
          isEditing(e.target) || isEditing(document.activeElement) ||
          document.querySelector('[role="dialog"], [aria-modal="true"], .drop-overlay, .fx-boot')) return;

      if (e.key.toLowerCase() === 'k' && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        const opt = permission.options.find((o) => o.kind === 'allow_once');
        if (opt) {
          e.preventDefault();
          submitOption(opt.optionId);
        }
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (/^[1-9]$/.test(e.key)) {
        const opt = permission.options[Number(e.key) - 1];
        if (!opt) return;
        e.preventDefault();
        submitOption(opt.optionId);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx((i) => (i + 1) % permission.options.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((i) => (i - 1 + permission.options.length) % permission.options.length);
      } else if (e.key === 'Enter' && !document.activeElement?.closest('button, a[href], [role="button"], [role="slider"]')) {
        e.preventDefault();
        const opt = permission.options[focusedIdx];
        if (opt) submitOption(opt.optionId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, resolved, submitted, permission, focusedIdx, submitOption]);

  const tc = permission.toolCall || {};
  const args = (tc.args || tc.rawInput || {}) as Record<string, unknown>;
  const preview =
    typeof args.CommandLine === 'string'
      ? args.CommandLine
      : typeof args.Path === 'string'
        ? args.Path
        : tc.title || tc.name || 'Tool action';

  if (resolved && permission.resolved) {
    const { kind, cancelled } = permission.resolved;
    let glyph = '·';
    let label = tr('RESOLVED', '已处理');
    let color = 'var(--fg-muted)';
    if (cancelled) {
      glyph = '−';
      label = tr('CANCEL', '已取消');
    } else if (kind === 'reject_once' || kind === 'reject_always') {
      glyph = '×';
      label = tr('DENY', '已拒绝');
      color = 'var(--ansi-red)';
    } else if (kind === 'allow_once' || kind === 'allow_always') {
      glyph = '✓';
      label = tr('ALLOW', '已允许');
      color = 'var(--ansi-green)';
    }
    return (
      <div
        className="tui-permission-box tty-entry"
        data-resolved="true"
        data-just-resolved={justResolved || undefined}
        style={{ '--receipt-color': color } as React.CSSProperties}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: 11.5,
          }}
        >
          <span style={{ color: 'var(--fg-muted)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span style={{ color, fontWeight: 700 }}>
              [{glyph} {label}]
            </span>{' '}
            <code style={{ color: 'var(--fg-secondary)' }}>{preview}</code>
          </span>
          <span style={{ color, fontWeight: 600, flexShrink: 0 }}>
            {permission.resolved.optionName}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="tui-permission-box tty-entry"
      data-resolved="false"
      role="region"
      aria-label="Tool permission prompt"
    >
      <div className="permission-head">
        <div className="permission-title">
          <span>{tr(`[!] PERMISSION REQUIRED :: ${tc.name || 'Tool'}`, `[!] 需要权限确认 :: ${tc.name || '工具'}`)}</span>
        </div>
        {typeof args.toolSummary === 'string' && (
          <span style={{ fontSize: 11, color: 'var(--fg-muted)' }}>{args.toolSummary}</span>
        )}
      </div>

      <div className="permission-cmd-preview">$ {preview}</div>

      <div className="permission-options">
        {permission.options.map((opt, idx) => (
          <button
            key={opt.optionId}
            type="button"
            className="permission-opt-btn"
            disabled={submitted}
            data-focused={focusedIdx === idx}
            data-kind={opt.kind}
            onMouseEnter={() => setFocusedIdx(idx)}
            onClick={() => submitOption(opt.optionId)}
          >
            <span style={{ fontWeight: 700 }}>{focusedIdx === idx ? '❯' : ' '}</span>
            <span className="keycap tabular">{idx + 1}</span>
            <span>{opt.name}</span>
          </button>
        ))}
      </div>

      <div className="permission-hint">
        {tr('KEYS:', '按键:')} <span className="keycap">1</span>–<span className="keycap">{permission.options.length}</span> {tr('select', '选择')} ·{' '}
        <span className="keycap">↑↓</span> {tr('move', '移动')} · <span className="keycap">Ctrl+K</span> {tr('quick-allow', '快速允许')}
      </div>
    </div>
  );
};
