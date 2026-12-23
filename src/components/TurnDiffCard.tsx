import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { GitDiffFile, TurnGitDiff } from '../types/acp';
import { FoldBody } from './FoldBody';

export interface ParsedDiffRow {
  type: 'context' | 'add' | 'del' | 'hunk';
  ln: string;
  sign: string;
  code: string;
}

export function parseUnifiedDiff(diffText: string): ParsedDiffRow[] {
  const normalized = diffText.replace(/\r\n/g, '\n').replace(/\n$/, '');
  if (!normalized) return [];
  const rows: ParsedDiffRow[] = [];
  let lineNo = 1;
  for (const raw of normalized.split('\n')) {
    if (
      raw.startsWith('diff --git') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ') ||
      raw.startsWith('old mode') ||
      raw.startsWith('new mode') ||
      raw.startsWith('new file mode') ||
      raw.startsWith('deleted file mode') ||
      raw.startsWith('copy from') ||
      raw.startsWith('copy to') ||
      raw.startsWith('rename from') ||
      raw.startsWith('rename to') ||
      raw.startsWith('similarity index') ||
      raw.startsWith('dissimilarity index')
    ) {
      continue;
    }
    if (raw.startsWith('Binary files ') || raw.startsWith('GIT binary patch')) {
      rows.push({ type: 'hunk', ln: '··', sign: '·', code: raw });
      continue;
    }
    if (raw.startsWith('\\ ')) {
      rows.push({ type: 'hunk', ln: '··', sign: '\\', code: raw.slice(2) });
      continue;
    }
    if (raw.startsWith('@@')) {
      const match = /\+(\d+)/.exec(raw);
      if (match) lineNo = Number(match[1]);
      rows.push({ type: 'hunk', ln: '··', sign: '…', code: raw });
    } else if (raw.startsWith('+')) {
      rows.push({ type: 'add', ln: String(lineNo++), sign: '+', code: raw.slice(1) });
    } else if (raw.startsWith('-')) {
      rows.push({ type: 'del', ln: '·', sign: '-', code: raw.slice(1) });
    } else {
      rows.push({
        type: 'context',
        ln: String(lineNo++),
        sign: ' ',
        code: raw.startsWith(' ') ? raw.slice(1) : raw,
      });
    }
  }
  return rows;
}

export const UnifiedDiffLines = React.memo(({ diff }: { diff: string }) => {
  const rows = parseUnifiedDiff(diff);
  return (
    <div className="tui-diff-lines">
      {rows.map((r, i) => (
        <div key={i} className="diff-row" data-type={r.type}>
          <span className="diff-ln tabular">{r.ln}</span>
          <span className="diff-sign">{r.sign}</span>
          <span className="diff-code">{r.code}</span>
        </div>
      ))}
    </div>
  );
});

interface TurnDiffCardProps {
  id: string;
  cwd: string;
  diff: TurnGitDiff;
  gitEnabled?: boolean;
  autoExpand: boolean;
  globalExpanded: boolean | null;
  onOpenGitPanel: () => void;
  onGitMutated: () => void;
  onMarkReverted: (id: string) => void;
}

export const TurnDiffCard = React.memo(
  ({
    id,
    cwd,
    diff,
    gitEnabled = true,
    autoExpand,
    globalExpanded,
    onOpenGitPanel,
    onGitMutated,
    onMarkReverted,
  }: TurnDiffCardProps) => {
    const { tr } = useI18n();
    const canUseGit = gitEnabled && diff.source !== 'tool' && Boolean(diff.beforeTree);
    const [open, setOpen] = useState(globalExpanded ?? autoExpand);
    const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>(() =>
      diff.files.length <= 2
        ? Object.fromEntries(diff.files.map((f) => [f.path, true]))
        : {}
    );
    const [confirmRevertAll, setConfirmRevertAll] = useState(false);
    const [confirmRevertFile, setConfirmRevertFile] = useState<string | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
    const [copiedPath, setCopiedPath] = useState<string | null>(null);
    const prevGlobal = useRef(globalExpanded);
    const feedbackTimerRef = useRef<number | null>(null);
    const copyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (feedbackTimerRef.current !== null) {
          window.clearTimeout(feedbackTimerRef.current);
          feedbackTimerRef.current = null;
        }
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      if (!confirmRevertFile) return;
      const timer = window.setTimeout(() => setConfirmRevertFile(null), 5000);
      return () => window.clearTimeout(timer);
    }, [confirmRevertFile]);

    useEffect(() => {
      if (globalExpanded !== prevGlobal.current && globalExpanded !== null) {
        setOpen(globalExpanded);
      }
      prevGlobal.current = globalExpanded;
    }, [globalExpanded]);

    const flashFeedback = (kind: 'ok' | 'err', text: string) => {
      setFeedback({ kind, text });
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      feedbackTimerRef.current = window.setTimeout(() => {
        feedbackTimerRef.current = null;
        setFeedback((cur) => (cur?.text === text ? null : cur));
      }, 3200);
    };

    const stagePaths = async (paths: string[], label: string) => {
      setBusyAction(label);
      try {
        const res = await fetch('/api/git/stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cwd, paths }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to stage');
        flashFeedback('ok', `staged ${paths.length} ${paths.length === 1 ? 'file' : 'files'}`);
        onGitMutated();
      } catch (err) {
        flashFeedback('err', err instanceof Error ? err.message : 'Stage failed');
      } finally {
        setBusyAction(null);
      }
    };

    const revertPaths = async (paths?: string[]) => {
      setBusyAction(paths ? `revert:${paths[0]}` : 'revert-all');
      try {
        const res = await fetch('/api/git/restore-snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd,
            beforeTree: diff.beforeTree,
            afterTree: diff.afterTree,
            paths,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to revert');
        if (!paths) {
          onMarkReverted(id);
          flashFeedback('ok', `reverted prompt (${data.restored} restored, ${data.removed} removed)`);
        } else {
          flashFeedback('ok', `reverted ${paths[0]}`);
        }
        onGitMutated();
      } catch (err) {
        flashFeedback('err', err instanceof Error ? err.message : 'Revert failed');
      } finally {
        setConfirmRevertAll(false);
        setConfirmRevertFile(null);
        setBusyAction(null);
      }
    };

    const copyPatch = async (file: GitDiffFile) => {
      try {
        await navigator.clipboard.writeText(file.diff);
        setCopiedPath(file.path);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedPath((p) => (p === file.path ? null : p));
        }, 1400);
      } catch {
        /* ignore */
      }
    };

    const toggleFile = (filePath: string) => {
      setExpandedFiles((prev) => ({ ...prev, [filePath]: !prev[filePath] }));
    };

    return (
      <section className="turn-diff-card tty-branch" aria-label="Prompt git diff">
        <div className="turn-diff-head">
          <button
            type="button"
            className="turn-diff-toggle"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <span className="turn-diff-glyph" aria-hidden="true">
              {diff.reverted ? '↺' : '◈'}
            </span>
            <span className="turn-diff-title">
              {diff.reverted ? tr('prompt diff (reverted)', '本轮改动（已撤销）') : tr('prompt diff', '本轮改动')}
            </span>
            <span className="turn-diff-meta tabular">
              {tr(`${diff.files.length} ${diff.files.length === 1 ? 'file' : 'files'}`, `${diff.files.length} 个文件`)}
            </span>
            <span className="tui-diff-stats tabular">
              <span className="stat-add">+{diff.totalAdditions}</span>
              <span className="stat-del">-{diff.totalDeletions}</span>
            </span>
            {diff.branch ? (
              <span className="turn-diff-branch">({diff.branch})</span>
            ) : (
              diff.source === 'tool' && <span className="turn-diff-branch">(workspace)</span>
            )}
            <span className="turn-diff-fold-tag">{open ? '[-]' : '[+]'}</span>
          </button>

          {canUseGit && (
            <div className="turn-diff-actions">
              {!diff.reverted && (
                <button
                  type="button"
                  className="tui-copy-btn"
                  disabled={busyAction !== null}
                  onClick={() => void stagePaths(diff.files.map((f) => f.path), 'stage-all')}
                  title={tr('Stage all files changed by this prompt', '暂存本轮修改的所有文件')}
                >
                  {busyAction === 'stage-all' ? '…' : tr('+stage', '+暂存')}
                </button>
              )}

              <button
                type="button"
                className="tui-copy-btn"
                onClick={onOpenGitPanel}
                title={tr('Open full Git Workbench', '打开完整 Git 工作台')}
              >
                git
              </button>

              {!diff.reverted &&
                (confirmRevertAll ? (
                  <>
                    <button
                      type="button"
                      className="tui-copy-btn turn-diff-danger"
                      disabled={busyAction !== null}
                      onClick={() => void revertPaths(undefined)}
                    >
                      {tr('confirm revert', '确认撤销')}
                    </button>
                    <button
                      type="button"
                      className="tui-copy-btn"
                      onClick={() => setConfirmRevertAll(false)}
                    >
                      {tr('cancel', '取消')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="tui-copy-btn"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmRevertAll(true)}
                    title={tr('Revert all working-tree edits made by this prompt', '撤销本轮所有工作区修改')}
                  >
                    {tr('revert', '撤销')}
                  </button>
                ))}
            </div>
          )}
        </div>

        {feedback && (
          <div className="turn-diff-feedback" data-kind={feedback.kind}>
            {feedback.kind === 'ok' ? '✓' : '!'} {feedback.text}
          </div>
        )}

        <FoldBody open={open}>
          <div className="turn-diff-files">
            {diff.files.map((file) => {
              const fileOpen = Boolean(expandedFiles[file.path]);
              return (
                <div key={file.path} className="tui-diff turn-diff-file">
                  <div className="tui-diff-header">
                    <button
                      type="button"
                      className="turn-diff-file-btn"
                      data-file-target={file.path}
                      onClick={() => toggleFile(file.path)}
                      aria-expanded={fileOpen}
                    >
                      <span className="git-status-badge" data-status={file.status}>
                        [{file.status}]
                      </span>
                      <span className="tui-diff-path">
                        {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                      </span>
                      <span className="tui-diff-stats tabular">
                        <span className="stat-add">+{file.additions}</span>
                        <span className="stat-del">-{file.deletions}</span>
                      </span>
                      <span style={{ color: 'var(--fg-dim)', fontSize: 10.5 }}>
                        {fileOpen ? '[-]' : '[+]'}
                      </span>
                    </button>

                    <div className="turn-diff-file-actions">
                      <button
                        type="button"
                        className="tui-copy-btn"
                        data-copied={copiedPath === file.path}
                        onClick={() => void copyPatch(file)}
                      >
                        {copiedPath === file.path ? tr('copied', '已复制') : tr('patch', '补丁')}
                      </button>
                      {canUseGit && !diff.reverted && (
                        <>
                          <button
                            type="button"
                            className="tui-copy-btn"
                            disabled={busyAction !== null}
                            onClick={() => void stagePaths([file.path], `stage:${file.path}`)}
                            title={tr('Stage this file', '暂存此文件')}
                          >
                            +
                          </button>
                          {confirmRevertFile === file.path ? (
                            <>
                              <button
                                type="button"
                                className="tui-copy-btn turn-diff-danger"
                                disabled={busyAction !== null}
                                onClick={() => void revertPaths([file.path])}
                              >
                                {tr('sure?', '确认?')}
                              </button>
                              <button
                                type="button"
                                className="tui-copy-btn"
                                disabled={busyAction !== null}
                                onClick={() => setConfirmRevertFile(null)}
                                aria-label="Cancel revert"
                                title={tr('Cancel revert', '取消撤销')}
                              >
                                {tr('no', '取消')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="tui-copy-btn"
                              disabled={busyAction !== null}
                              onClick={() => setConfirmRevertFile(file.path)}
                              title={tr('Revert this file to pre-prompt state', '撤销此文件到提问前状态')}
                            >
                              ↺
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <FoldBody open={fileOpen}>
                    <UnifiedDiffLines diff={file.diff} />
                  </FoldBody>
                </div>
              );
            })}
          </div>
        </FoldBody>
      </section>
    );
  }
);
