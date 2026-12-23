import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { ToolCallItem } from '../types/acp';
import { FoldBody } from './FoldBody';
import { ChatImage } from './ChatImage';

interface ToolCallBlockProps {
  tool: ToolCallItem;
  globalExpanded: boolean | null;
}

const STATUS_LABELS: Record<ToolCallItem['status'], { en: string; zh: string }> = {
  pending: { en: 'Pending', zh: '等待中' },
  in_progress: { en: 'Running', zh: '运行中' },
  completed: { en: 'Succeeded', zh: '已完成' },
  failed: { en: 'Failed', zh: '已失败' },
  cancelled: { en: 'Cancelled', zh: '已取消' },
  unconfirmed: { en: 'Outcome not reported', zh: '未返回结果' },
};

function formatToolDisplayName(name: string, kind?: string): string {
  const map: Record<string, string> = {
    run_command: 'Bash',
    read_file: 'Read',
    write_file: 'Write',
    edit_file: 'Edit',
    search_web: 'WebSearch',
    list_dir: 'List',
    grep_search: 'Grep',
    find_by_name: 'Glob',
    invoke_subagent: 'Subagent',
  };
  if (map[name]) return map[name];
  if (kind === 'execute') return 'Bash';
  if (kind === 'read') return 'Read';
  if (kind === 'edit') return 'Edit';
  if (kind === 'search') return 'Search';
  return name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractArgPreview(tool: ToolCallItem): string {
  if (tool.title && tool.title !== tool.name) return tool.title;
  const args = tool.args || {};
  const priorityKeys = ['CommandLine', 'Path', 'path', 'command', 'query', 'Pattern', 'Url'];
  for (const key of priorityKeys) {
    if (typeof args[key] === 'string' && args[key]) {
      return String(args[key]);
    }
  }
  const first = Object.values(args).find((v) => typeof v === 'string' && v.length > 0);
  return first ? String(first) : '';
}

interface DiffLine {
  type: 'context' | 'add' | 'del' | 'hunk';
  ln: string;
  sign: string;
  text: string;
}

function buildSimpleDiffLines(oldText = '', newText = ''): { lines: DiffLine[]; adds: number; dels: number } {
  const oldLines = oldText ? oldText.split('\n') : [];
  const newLines = newText ? newText.split('\n') : [];
  const lines: DiffLine[] = [];
  let lnOld = 1;
  let lnNew = 1;
  let adds = 0;
  let dels = 0;

  for (const l of oldLines) {
    lines.push({ type: 'del', ln: String(lnOld++), sign: '-', text: l });
    dels++;
  }
  for (const l of newLines) {
    lines.push({ type: 'add', ln: String(lnNew++), sign: '+', text: l });
    adds++;
  }
  return { lines, adds, dels };
}

type DetailPart = Exclude<ToolCallItem['outputParts'][number], { type: 'image' }>;
const ToolOutput = React.memo(({ parts }: { parts: DetailPart[] }) => (
  <>{parts.map((part, idx) => {
    if (part.type === 'diff') {
      const { lines, adds, dels } = buildSimpleDiffLines(part.oldText, part.newText);
      return (
        <div key={idx} className="tui-diff" style={{ marginTop: 6 }}>
          <div className="tui-diff-header">
            <span className="tui-diff-path">diff :: {part.path}</span>
            <span className="tui-diff-stats tabular">
              <span className="stat-add">+{adds}</span>
              <span className="stat-del">-{dels}</span>
            </span>
          </div>
          <div className="tui-diff-lines">
            {lines.map((dl, li) => (
              <div key={li} className="diff-row" data-type={dl.type}>
                <span className="diff-ln tabular">{dl.ln}</span>
                <span className="diff-sign">{dl.sign}</span>
                <span className="diff-code">{dl.text}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div key={idx} className="tool-output-box">
        <pre className="tool-output-pre">{part.text}</pre>
      </div>
    );
  })}</>
));

export const ToolCallBlock = React.memo(({ tool, globalExpanded }: ToolCallBlockProps) => {
  const { locale, tr } = useI18n();
  const hasDiff = tool.outputParts.some((p) => p.type === 'diff');
  const [open, setOpen] = useState(
    tool.status !== 'completed' && (globalExpanded ?? (hasDiff || tool.status === 'failed'))
  );
  const previousGlobalExpanded = useRef(globalExpanded);
  const [justCompleted, setJustCompleted] = useState(false);
  const prevStatus = useRef(tool.status);
  const [elapsedMs, setElapsedMs] = useState<number | null>(() => {
    if (tool.completedAt !== undefined) return Math.max(0, tool.completedAt - tool.startedAt);
    if (tool.status === 'in_progress') return Math.max(0, Date.now() - tool.startedAt);
    return null;
  });

  useEffect(() => {
    if (globalExpanded !== previousGlobalExpanded.current && globalExpanded !== null) {
      setOpen(globalExpanded);
    }
    previousGlobalExpanded.current = globalExpanded;
  }, [globalExpanded]);

  useEffect(() => {
    if (prevStatus.current !== 'completed' && tool.status === 'completed') {
      setOpen(false);
      setJustCompleted(true);
      const t = window.setTimeout(() => setJustCompleted(false), 380);
      prevStatus.current = tool.status;
      return () => window.clearTimeout(t);
    }
    setJustCompleted(false);
    prevStatus.current = tool.status;
  }, [tool.status]);

  useEffect(() => {
    if (tool.status === 'in_progress') {
      setElapsedMs(Math.max(0, Date.now() - tool.startedAt));
      const id = window.setInterval(() => {
        setElapsedMs(Math.max(0, Date.now() - tool.startedAt));
      }, 100);
      return () => window.clearInterval(id);
    }
    if (tool.completedAt !== undefined) {
      setElapsedMs(Math.max(10, tool.completedAt - tool.startedAt));
    }
  }, [tool.status, tool.startedAt, tool.completedAt]);

  const displayName = formatToolDisplayName(tool.name, tool.kind);
  const argPreview = extractArgPreview(tool);
  const label = STATUS_LABELS[tool.status][locale];
  const statusDetail =
    tool.exitCode === undefined
      ? label
      : `${label} · ${tr('exit code', '退出码')} ${tool.exitCode}`;

  const summaryLine = useMemo(() => {
    if (tool.status === 'pending') return tr('queued…', '排队中…');
    if (tool.status === 'in_progress') return tr('running…', '运行中…');
    for (const part of tool.outputParts) {
      if (part.type === 'image') return tr('Image result', '图像结果');
      if (part.type === 'diff') {
        const adds = part.newText ? part.newText.split('\n').length : 0;
        const dels = part.oldText ? part.oldText.split('\n').length : 0;
        return tr(
          `patched ${part.path} (+${adds} / -${dels} lines)`,
          `已修改 ${part.path} (+${adds} / -${dels} 行)`,
        );
      }
      if (part.type === 'text' && part.text.trim()) {
        const lines = part.text.trim().split('\n');
        const firstLine = lines[0].slice(0, 96);
        return lines.length > 1
          ? `${firstLine}  [${lines.length} ${tr('lines', '行')}]`
          : firstLine;
      }
    }
    return statusDetail;
  }, [tool.status, tool.outputParts, statusDetail, tr]);

  const details = useMemo(() => tool.outputParts.filter(part => part.type !== 'image'), [tool.outputParts]);
  const hasExpandableBody = details.length > 0;
  const durationLabel =
    elapsedMs === null
      ? null
      : elapsedMs >= 1000
        ? `${(elapsedMs / 1000).toFixed(1)}s`
        : `${Math.round(elapsedMs)}ms`;

  return (
    <div className="tui-tool tty-branch" data-status={tool.status}>
      <button
        type="button"
        className="tool-header-row"
        onClick={() => hasExpandableBody && setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span
          className={`tool-status-glyph${justCompleted ? ' tty-tool-flash' : ''}`}
          data-status={tool.status}
          role="img"
          aria-label={statusDetail}
          title={statusDetail}
        >
          {justCompleted && (
            <>
              <span className="cytus-ring" aria-hidden="true" />
              <span className="cytus-ring-echo" aria-hidden="true" />
            </>
          )}
          ●
        </span>

        <span className="tool-name">{displayName}</span>

        {argPreview && (
          <span className="tool-arg-summary">
            <span className="tool-arg-parens">(</span>
            {argPreview}
            <span className="tool-arg-parens">)</span>
          </span>
        )}

        <span className="tool-meta-right tabular">
          {durationLabel && <span>[{durationLabel}]</span>}
          {hasExpandableBody && (
            <span style={{ color: 'var(--fg-dim)' }}>{open ? '[-]' : '[+]'}</span>
          )}
        </span>
      </button>

      <div className="tool-branch">
        <span className="tool-elbow" aria-hidden="true">
          ⎿
        </span>
        <div className="tool-branch-content">
          <div className="tool-summary-line">
            <span className="tool-summary-text" data-status={tool.status}>
              {summaryLine}
            </span>
          </div>

          {hasExpandableBody && (
            <FoldBody open={open}><ToolOutput parts={details} /></FoldBody>
          )}
          {tool.outputParts.map((part, index) => part.type === 'image' &&
            <ChatImage key={index} source={part.src} name={part.name} />)}
        </div>
      </div>
    </div>
  );
});
