import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  GitBranchInfo,
  GitCommitInfo,
  GitDiffFile,
  GitStashEntry,
  GitStatusResponse,
} from '../types/acp';
import { FoldBody } from './FoldBody';
import { UnifiedDiffLines } from './TurnDiffCard';
import { useI18n } from '../i18n';

type GitSubTab = 'changes' | 'log' | 'branches' | 'stash';

interface GitPanelProps {
  cwd: string;
  includeUntracked: boolean;
  refreshSignal: number;
  onGitMutated: () => void;
}

export const GitPanel: React.FC<GitPanelProps> = ({
  cwd,
  includeUntracked,
  refreshSignal,
  onGitMutated,
}) => {
  const { tr } = useI18n();
  const [subTab, setSubTab] = useState<GitSubTab>('changes');
  const [status, setStatus] = useState<GitStatusResponse | null>(null);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [commitDiffs, setCommitDiffs] = useState<Record<string, GitDiffFile[]>>({});
  const [loadingCommitSha, setLoadingCommitSha] = useState<string | null>(null);

  const [commitMsg, setCommitMsg] = useState('');
  const [amend, setAmend] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [stashMsg, setStashMsg] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [confirmDropStash, setConfirmDropStash] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const reqCtrl = useRef<AbortController | null>(null);
  const commitDiffCtrl = useRef<AbortController | null>(null);
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      commitDiffCtrl.current?.abort();
    };
  }, []);

  // Reset panel UI state whenever the active workspace changes
  useEffect(() => {
    commitDiffCtrl.current?.abort();
    commitDiffCtrl.current = null;
    setExpandedFiles({});
    setExpandedCommit(null);
    setCommitDiffs({});
    setLoadingCommitSha(null);
    setCommitMsg('');
    setAmend(false);
    setNewBranchName('');
    setStashMsg('');
    setConfirmDiscard(null);
    setConfirmDropStash(null);
    setFeedback(null);
  }, [cwd]);

  // Auto-dismiss destructive confirmations after 5s
  useEffect(() => {
    if (confirmDiscard === null && confirmDropStash === null) return;
    const timer = window.setTimeout(() => {
      setConfirmDiscard(null);
      setConfirmDropStash(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [confirmDiscard, confirmDropStash]);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedback((cur) => (cur?.text === text ? null : cur));
    }, 3600);
  }, []);

  const loadAll = useCallback(async () => {
    reqCtrl.current?.abort();
    const ctrl = new AbortController();
    reqCtrl.current = ctrl;
    setLoading(true);
    try {
      const q = `cwd=${encodeURIComponent(cwd)}`;
      const statusRes = await fetch(`/api/git/status?${q}&untracked=${includeUntracked ? '1' : '0'}`, {
        signal: ctrl.signal,
      });
      if (!statusRes.ok) throw new Error('Git status unavailable');
      const rawStatus = (await statusRes.json()) as Partial<GitStatusResponse>;
      if (ctrl.signal.aborted) return;
      const statusData: GitStatusResponse = {
        ...rawStatus,
        isGitRepo: Boolean(rawStatus?.isGitRepo),
        staged: Array.isArray(rawStatus?.staged) ? rawStatus.staged : [],
        unstaged: Array.isArray(rawStatus?.unstaged) ? rawStatus.unstaged : [],
      };
      setStatus(statusData);

      if (statusData.isGitRepo) {
        const [brRes, logRes, stRes] = await Promise.all([
          fetch(`/api/git/branches?${q}`, { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : { branches: [] })),
          fetch(`/api/git/log?${q}&limit=25`, { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : { commits: [] })),
          fetch(`/api/git/stashes?${q}`, { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : { stashes: [] })),
        ]);
        if (ctrl.signal.aborted) return;
        setBranches(brRes.branches || []);
        setCommits(logRes.commits || []);
        setStashes(stRes.stashes || []);
      } else {
        setBranches([]);
        setCommits([]);
        setStashes([]);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setStatus({
          isGitRepo: false,
          staged: [],
          unstaged: [],
          error: err instanceof Error ? err.message : 'Failed to inspect git repository',
        });
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [cwd, includeUntracked]);

  useEffect(() => {
    void loadAll();
    return () => reqCtrl.current?.abort();
  }, [loadAll, refreshSignal]);

  const runAction = async (
    label: string,
    endpoint: string,
    body: Record<string, unknown>,
    successMsg: string | ((data: Record<string, unknown>) => string)
  ) => {
    setBusy(label);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd, ...body }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        throw new Error(String(data.error || 'Git action failed'));
      }
      notify('ok', typeof successMsg === 'function' ? successMsg(data) : successMsg);
      onGitMutated();
      await loadAll();
      return true;
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Git action failed');
      return false;
    } finally {
      setBusy(null);
      setConfirmDiscard(null);
      setConfirmDropStash(null);
    }
  };

  const toggleCommitDiff = async (sha: string) => {
    if (expandedCommit === sha) {
      setExpandedCommit(null);
      return;
    }
    setExpandedCommit(sha);
    if (commitDiffs[sha]) return;
    commitDiffCtrl.current?.abort();
    const ctrl = new AbortController();
    commitDiffCtrl.current = ctrl;
    const requestCwd = cwd;
    setLoadingCommitSha(sha);
    try {
      const res = await fetch(
        `/api/git/commit/${encodeURIComponent(sha)}?cwd=${encodeURIComponent(requestCwd)}`,
        { signal: ctrl.signal }
      );
      if (!res.ok) throw new Error('Failed to load commit diff');
      const data = (await res.json()) as { files?: GitDiffFile[]; error?: string };
      if (ctrl.signal.aborted || cwdRef.current !== requestCwd) return;
      setCommitDiffs((prev) => ({ ...prev, [sha]: Array.isArray(data.files) ? data.files : [] }));
    } catch (err) {
      if (!ctrl.signal.aborted && cwdRef.current === requestCwd) {
        notify('err', err instanceof Error ? err.message : 'Failed to load commit diff');
      }
    } finally {
      if (!ctrl.signal.aborted && cwdRef.current === requestCwd) {
        setLoadingCommitSha((cur) => (cur === sha ? null : cur));
      }
    }
  };

  const totalChanged = (status?.staged.length || 0) + (status?.unstaged.length || 0);

  const handleCommit = async (stageAll: boolean) => {
    if (!commitMsg.trim() || busy !== null || !(totalChanged > 0 || amend)) return;
    const ok = await runAction(
      'commit',
      '/api/git/commit',
      { message: commitMsg, stageAll, amend },
      (d) => `committed ${String(d.sha || '')} · ${String(d.subject || '')}`
    );
    if (ok) {
      setCommitMsg('');
      setAmend(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    const ok = await runAction(
      'create-branch',
      '/api/git/branch/create',
      { branch: newBranchName.trim() },
      `created & switched to ${newBranchName.trim()}`
    );
    if (ok) setNewBranchName('');
  };

  const handleStashPush = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await runAction(
      'stash-push',
      '/api/git/stash/push',
      { message: stashMsg.trim() || undefined, includeUntracked },
      'working tree stashed'
    );
    if (ok) setStashMsg('');
  };

  const toggleFile = (key: string) => {
    setExpandedFiles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="git-workbench">
      {/* Branch + sync strip */}
      <div className="git-wb-head">
        <div className="git-wb-branch-row">
          <span className="git-wb-branch">
            {!status
              ? 'git'
              : status.isGitRepo
                ? `git:(${status.branch || 'HEAD'})`
                : tr('not a git repo', '非 Git 仓库')}
          </span>
          {status?.isGitRepo && status.headSha && (
            <span className="git-wb-sha tabular">{status.headSha}</span>
          )}
          {status?.isGitRepo && ((status.ahead || 0) > 0 || (status.behind || 0) > 0) && (
            <span className="git-wb-sync tabular">
              {status.ahead ? `↑${status.ahead}` : ''}
              {status.ahead && status.behind ? ' ' : ''}
              {status.behind ? `↓${status.behind}` : ''}
            </span>
          )}
        </div>
        <button
          type="button"
          className="tui-copy-btn"
          disabled={loading || busy !== null}
          onClick={() => void loadAll()}
        >
          {loading ? '…' : '[↻]'}
        </button>
      </div>

      {status?.isGitRepo && (
        <div className="git-subtabs tabular">
          <button
            type="button"
            className="quiet-link"
            data-active={subTab === 'changes'}
            onClick={() => setSubTab('changes')}
          >
            {tr(`changes (${totalChanged})`, `改动 (${totalChanged})`)}
          </button>
          <button
            type="button"
            className="quiet-link"
            data-active={subTab === 'log'}
            onClick={() => setSubTab('log')}
          >
            {tr(`log (${commits.length})`, `日志 (${commits.length})`)}
          </button>
          <button
            type="button"
            className="quiet-link"
            data-active={subTab === 'branches'}
            onClick={() => setSubTab('branches')}
          >
            {tr(`branches (${branches.length})`, `分支 (${branches.length})`)}
          </button>
          <button
            type="button"
            className="quiet-link"
            data-active={subTab === 'stash'}
            onClick={() => setSubTab('stash')}
          >
            {tr(`stash (${stashes.length})`, `贮藏 (${stashes.length})`)}
          </button>
        </div>
      )}

      {feedback && (
        <div className="turn-diff-feedback" data-kind={feedback.kind}>
          {feedback.kind === 'ok' ? '✓' : '!'} {feedback.text}
        </div>
      )}

      {!loading && status && !status.isGitRepo && (
        <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
          {status.error || tr('Open a git repository workspace to use diff, staging, commits, branches, and stashes.', '请打开一个 Git 仓库工作区以使用差异、暂存、提交、分支与贮藏功能。')}
        </div>
      )}

      {/* CHANGES TAB */}
      {status?.isGitRepo && subTab === 'changes' && (
        <div key="git-changes" className="git-section-stack tty-buffer-redraw">
          {/* Quick Commit Composer */}
          <div className="git-commit-box">
            <input
              type="text"
              className="settings-input"
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  (e.metaKey || e.ctrlKey) &&
                  commitMsg.trim() &&
                  busy === null &&
                  (totalChanged > 0 || amend)
                ) {
                  e.preventDefault();
                  void handleCommit(status.staged.length === 0 && totalChanged > 0);
                }
              }}
              placeholder={tr('commit message… (⌘↵ commit)', '提交说明… (⌘↵ 提交)')}
              aria-label="Git commit message"
            />
            <div className="git-commit-actions">
              <button
                type="button"
                className="settings-seg-btn"
                data-active={amend}
                onClick={() => setAmend((v) => !v)}
                title={tr('Amend previous commit', '追加修订上次提交')}
              >
                {tr('amend', '修订')}
              </button>
              <span style={{ flex: 1 }} />
              {amend && totalChanged === 0 && (
                <button
                  type="button"
                  className="settings-seg-btn"
                  data-active="true"
                  disabled={!commitMsg.trim() || busy !== null}
                  onClick={() => void handleCommit(false)}
                  title={tr('Amend previous commit message', '修订上次提交说明')}
                >
                  {busy === 'commit' ? '…' : tr('amend commit', '修订提交')}
                </button>
              )}
              {status.staged.length > 0 && (
                <button
                  type="button"
                  className="settings-seg-btn"
                  data-active="true"
                  disabled={!commitMsg.trim() || busy !== null}
                  onClick={() => void handleCommit(false)}
                >
                  {busy === 'commit' ? '…' : tr(`commit (${status.staged.length})`, `提交 (${status.staged.length})`)}
                </button>
              )}
              {totalChanged > 0 && (
                <button
                  type="button"
                  className="settings-seg-btn"
                  data-active={status.staged.length === 0}
                  disabled={!commitMsg.trim() || busy !== null}
                  onClick={() => void handleCommit(true)}
                  title={tr('Stage all changes and commit', '暂存所有改动并提交')}
                >
                  {tr('stage & commit', '暂存并提交')}
                </button>
              )}
            </div>
          </div>

          {totalChanged === 0 && !loading && (
            <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
              {tr('working tree clean (0 uncommitted changes)', '工作区干净（0 处未提交改动）')}
            </div>
          )}

          {/* STAGED SECTION */}
          {status.staged.length > 0 && (
            <div className="git-group">
              <div className="git-group-head">
                <span className="git-group-label">{tr(`staged (${status.staged.length})`, `已暂存 (${status.staged.length})`)}</span>
                <button
                  type="button"
                  className="tui-copy-btn"
                  disabled={busy !== null}
                  onClick={() => void runAction('unstage-all', '/api/git/unstage', { all: true }, 'unstaged all files')}
                >
                  {tr('unstage all', '全部取消暂存')}
                </button>
              </div>
              {status.staged.map((file) => {
                const key = `staged:${file.path}`;
                const isOpen = Boolean(expandedFiles[key]);
                return (
                  <div key={key} className="tui-diff">
                    <div className="tui-diff-header">
                      <button
                        type="button"
                        className="turn-diff-file-btn"
                        onClick={() => toggleFile(key)}
                        aria-expanded={isOpen}
                      >
                        <span className="git-status-badge" data-status={file.status}>
                          [{file.status}]
                        </span>
                        <span className="tui-diff-path">{file.path}</span>
                        <span className="tui-diff-stats tabular">
                          <span className="stat-add">+{file.additions}</span>
                          <span className="stat-del">-{file.deletions}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tui-copy-btn"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(`unstage:${file.path}`, '/api/git/unstage', { paths: [file.path] }, `unstaged ${file.path}`)
                        }
                        title="Unstage file"
                      >
                        −
                      </button>
                    </div>
                    <FoldBody open={isOpen}>
                      <UnifiedDiffLines diff={file.diff} />
                    </FoldBody>
                  </div>
                );
              })}
            </div>
          )}

          {/* UNSTAGED & UNTRACKED SECTION */}
          {status.unstaged.length > 0 && (
            <div className="git-group">
              <div className="git-group-head">
                <span className="git-group-label">{tr(`changes (${status.unstaged.length})`, `未暂存 (${status.unstaged.length})`)}</span>
                <button
                  type="button"
                  className="tui-copy-btn"
                  disabled={busy !== null}
                  onClick={() => void runAction('stage-all', '/api/git/stage', { all: true }, 'staged all changes')}
                >
                  {tr('stage all', '全部暂存')}
                </button>
              </div>
              {status.unstaged.map((file) => {
                const key = `unstaged:${file.path}`;
                const isOpen = Boolean(expandedFiles[key]);
                return (
                  <div key={key} className="tui-diff">
                    <div className="tui-diff-header">
                      <button
                        type="button"
                        className="turn-diff-file-btn"
                        onClick={() => toggleFile(key)}
                        aria-expanded={isOpen}
                      >
                        <span className="git-status-badge" data-status={file.status}>
                          [{file.status}]
                        </span>
                        <span className="tui-diff-path">{file.path}</span>
                        <span className="tui-diff-stats tabular">
                          <span className="stat-add">+{file.additions}</span>
                          <span className="stat-del">-{file.deletions}</span>
                        </span>
                      </button>
                      <div className="turn-diff-file-actions">
                        <button
                          type="button"
                          className="tui-copy-btn"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(`stage:${file.path}`, '/api/git/stage', { paths: [file.path] }, `staged ${file.path}`)
                          }
                          title="Stage file"
                        >
                          +
                        </button>
                        {confirmDiscard === file.path ? (
                          <>
                            <button
                              type="button"
                              className="tui-copy-btn turn-diff-danger"
                              disabled={busy !== null}
                              onClick={() =>
                                void runAction(`discard:${file.path}`, '/api/git/discard', { path: file.path }, `discarded ${file.path}`)
                              }
                            >
                              {tr('sure?', '确认?')}
                            </button>
                            <button
                              type="button"
                              className="tui-copy-btn"
                              disabled={busy !== null}
                              onClick={() => setConfirmDiscard(null)}
                              aria-label="Cancel discard"
                              title={tr('Cancel discard', '取消丢弃')}
                            >
                              {tr('no', '取消')}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="tui-copy-btn"
                            disabled={busy !== null}
                            onClick={() => setConfirmDiscard(file.path)}
                            title={tr('Discard changes to this file', '丢弃此文件的修改')}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                    <FoldBody open={isOpen}>
                      <UnifiedDiffLines diff={file.diff} />
                    </FoldBody>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LOG TAB */}
      {status?.isGitRepo && subTab === 'log' && (
        <div key="git-log" className="git-section-stack tty-buffer-redraw">
          {commits.length === 0 ? (
            <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
              {tr('no commits yet', '暂无提交记录')}
            </div>
          ) : (
            commits.map((c) => {
              const isOpen = expandedCommit === c.sha;
              const files = commitDiffs[c.sha];
              return (
                <div key={c.sha} className="git-log-item">
                  <button
                    type="button"
                    className="git-log-row"
                    data-active={isOpen}
                    onClick={() => void toggleCommitDiff(c.sha)}
                    aria-expanded={isOpen}
                  >
                    <span className="git-log-sha tabular">{c.shortSha}</span>
                    <span className="git-log-subject">{c.subject}</span>
                    <span className="git-log-date tabular">{c.relativeDate}</span>
                  </button>
                  {c.refs && <div className="git-log-refs">{c.refs}</div>}
                  <FoldBody open={isOpen}>
                    <div className="git-log-diff">
                      {loadingCommitSha === c.sha && (
                        <div style={{ fontSize: 11, color: 'var(--fg-dim)', padding: '6px 8px' }}>
                          {tr('loading commit patch…', '正在加载提交差异…')}
                        </div>
                      )}
                      {files && files.length === 0 && (
                        <div style={{ fontSize: 11, color: 'var(--fg-dim)', padding: '6px 8px' }}>
                          {tr('(empty commit diff)', '（空提交差异）')}
                        </div>
                      )}
                      {files?.map((f) => (
                        <div key={f.path} className="tui-diff" style={{ marginTop: 6 }}>
                          <div className="tui-diff-header">
                            <span className="tui-diff-path">
                              [{f.status}] {f.path}
                            </span>
                            <span className="tui-diff-stats tabular">
                              <span className="stat-add">+{f.additions}</span>
                              <span className="stat-del">-{f.deletions}</span>
                            </span>
                          </div>
                          <UnifiedDiffLines diff={f.diff} />
                        </div>
                      ))}
                    </div>
                  </FoldBody>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* BRANCHES TAB */}
      {status?.isGitRepo && subTab === 'branches' && (
        <div key="git-branches" className="git-section-stack tty-buffer-redraw">
          <form className="git-inline-form" onSubmit={handleCreateBranch}>
            <input
              type="text"
              className="settings-input"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder={tr('new branch name…', '新分支名称…')}
              aria-label="New branch name"
            />
            <button
              type="submit"
              className="settings-seg-btn"
              data-active={Boolean(newBranchName.trim())}
              disabled={!newBranchName.trim() || busy !== null}
            >
              {tr('+ create', '+ 创建')}
            </button>
          </form>

          <div className="git-branch-list">
            {branches.map((b) => (
              <div key={b.name} className="git-branch-row" data-current={b.current}>
                <div className="git-branch-info">
                  <div className="git-branch-name-line">
                    <span className="git-branch-mark">{b.current ? '*' : ' '}</span>
                    <span className="git-branch-name">{b.name}</span>
                    {b.upstream && <span className="git-branch-up">→ {b.upstream}</span>}
                  </div>
                  {b.subject && <div className="git-branch-subj">{b.subject}</div>}
                </div>
                {!b.current && (
                  <button
                    type="button"
                    className="tui-copy-btn"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(`checkout:${b.name}`, '/api/git/checkout', { branch: b.name }, `switched to ${b.name}`)
                    }
                  >
                    {tr('checkout', '切换')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STASH TAB */}
      {status?.isGitRepo && subTab === 'stash' && (
        <div key="git-stash" className="git-section-stack tty-buffer-redraw">
          <form className="git-inline-form" onSubmit={handleStashPush}>
            <input
              type="text"
              className="settings-input"
              value={stashMsg}
              onChange={(e) => setStashMsg(e.target.value)}
              placeholder={tr('optional stash label…', '可选贮藏备注…')}
              aria-label="Stash label"
            />
            <button
              type="submit"
              className="settings-seg-btn"
              data-active={totalChanged > 0}
              disabled={totalChanged === 0 || busy !== null}
            >
              {tr('stash', '贮藏')}
            </button>
          </form>

          {stashes.length === 0 ? (
            <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
              {tr('no saved stashes', '暂无已保存的贮藏')}
            </div>
          ) : (
            <div className="git-branch-list">
              {stashes.map((st) => (
                <div key={st.ref} className="git-branch-row">
                  <div className="git-branch-info">
                    <div className="git-branch-name-line">
                      <span className="git-log-sha tabular">{st.ref}</span>
                      <span className="git-log-date tabular">{st.relativeDate}</span>
                    </div>
                    <div className="git-branch-subj">{st.message}</div>
                  </div>
                  <div className="turn-diff-file-actions">
                    <button
                      type="button"
                      className="tui-copy-btn"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction(`apply:${st.index}`, '/api/git/stash/apply', { index: st.index, pop: false }, `applied ${st.ref}`)
                      }
                    >
                      {tr('apply', '应用')}
                    </button>
                    <button
                      type="button"
                      className="tui-copy-btn"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction(`pop:${st.index}`, '/api/git/stash/apply', { index: st.index, pop: true }, `popped ${st.ref}`)
                      }
                    >
                      {tr('pop', '弹出')}
                    </button>
                    {confirmDropStash === st.index ? (
                      <>
                        <button
                          type="button"
                          className="tui-copy-btn turn-diff-danger"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(`drop:${st.index}`, '/api/git/stash/drop', { index: st.index }, `dropped ${st.ref}`)
                          }
                        >
                          {tr('sure?', '确认?')}
                        </button>
                        <button
                          type="button"
                          className="tui-copy-btn"
                          disabled={busy !== null}
                          onClick={() => setConfirmDropStash(null)}
                          aria-label="Cancel drop stash"
                          title={tr('Cancel drop stash', '取消删除贮藏')}
                        >
                          {tr('no', '取消')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="tui-copy-btn"
                        disabled={busy !== null}
                        onClick={() => setConfirmDropStash(st.index)}
                      >
                        {tr('drop', '删除')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
