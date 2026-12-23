import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SidebarMotionPhase } from '../hooks/useSidebarMotion';
import type { TokenRateMetrics } from '../hooks/useTokenRate';
import type {
  InspectorTab,
  QuotaUsageResponse,
  SwarmMemberInfo,
  SwarmSnapshot,
  ThemeId,
  TranscriptEntry,
  UsageInfo,
} from '../types/acp';
import { PaneLock } from './AmbientFx';
import { GeminiPortrait } from './GeminiPortrait';
import { GitPanel } from './GitPanel';
import { PhysicsSculpture } from './PhysicsSculpture';
import type { SculptureSpec } from '../data/physicsSculptures';
import { SwarmSidePanel } from './SwarmBoard';
import { TelemetryRail } from './TelemetryRail';
import { BrailleSpinner, renderAsciiBar } from './TerminalWidgets';
import { formatQuotaAgeLocalized, useI18n } from '../i18n';

interface InspectorDrawerProps {
  theme?: ThemeId;
  activeTab: InspectorTab;
  motionPhase?: SidebarMotionPhase;
  motionEpoch?: number;
  onSelectTab: (tab: InspectorTab) => void;
  cwd: string;
  activeSessionId?: string | null;
  swarm?: SwarmSnapshot | null;
  onOpenSwarmBoard?: (focusSeq?: number) => void;
  onOpenSwarmMember?: (member: SwarmMemberInfo) => void;
  usage: UsageInfo;
  quotaData: QuotaUsageResponse | null;
  quotaRefreshing?: boolean;
  onRefreshQuota: (options?: { force?: boolean; minAgeMs?: number }) => void;
  entries: TranscriptEntry[];
  isStreaming: boolean;
  tokenRate: TokenRateMetrics;
  sculptureAdvanceSignal: number;
  onRunCompact: () => void;
  gitEnabled?: boolean;
  gitIncludeUntracked?: boolean;
  gitRefreshSignal?: number;
  onGitMutated?: () => void;
  width?: number | null;
}

function formatQuotaAge(fetchedAt: string | undefined, nowMs: number): string | null {
  if (!fetchedAt) return null;
  const ts = Date.parse(fetchedAt);
  if (Number.isNaN(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

const SHORTCUTS = [
  { keys: ['↵'], desc: 'Submit prompt', zh: '发送消息' },
  { keys: ['Shift', '↵'], desc: 'Insert newline', zh: '插入换行' },
  { keys: ['Shift', 'Tab'], desc: 'Cycle mode (Default / Accept / Auto / Plan)', zh: '切换执行模式（Default / Accept / Auto / Plan）' },
  { keys: ['Tab'], desc: 'Accept / command or @ file', zh: '补全 / 命令或 @ 文件' },
  { keys: ['Esc'], desc: 'Interrupt stream or close panel', zh: '中断生成或关闭面板' },
  { keys: ['Ctrl', 'O'], desc: 'Toggle all thinking & tool folds', zh: '全部展开 / 收起思考与工具记录' },
  { keys: ['Ctrl', 'R'], desc: 'Toggle Git Diff inspector pane', zh: '切换 Git 差异检查面板' },
  { keys: ['⌥', 'S'], desc: 'Toggle full-screen live Swarm Board', zh: '切换全屏实时 Swarm 协作面板' },
  { keys: ['Ctrl', 'K'], desc: 'Quick-approve active permission', zh: '快速批准当前权限请求' },
  { keys: ['1', '2', '3'], desc: 'Choose permission option', zh: '选择权限确认选项' },
  { keys: ['⌘', 'K'], desc: 'Open fzf Command Palette', zh: '打开模糊搜索命令面板' },
  { keys: ['⌘', 'J'], desc: 'Find and jump to a prompt in this chat', zh: '搜索并跳转到本会话中的提问' },
  { keys: ['⌘', '⇧', 'Q'], desc: 'Quote selected text or TeX formula', zh: '引用选中文本或 TeX 公式' },
  { keys: ['⌘', 'B'], desc: 'Toggle [01] Sessions pane', zh: '切换左侧会话栏' },
  { keys: ['⌘', 'V'], desc: 'Paste clipboard image into prompt', zh: '将剪贴板图片粘贴到输入框' },
];

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  theme = 'obsidian-amber',
  activeTab,
  motionPhase,
  motionEpoch = 0,
  onSelectTab,
  cwd,
  activeSessionId = null,
  swarm = null,
  onOpenSwarmBoard,
  onOpenSwarmMember,
  usage,
  quotaData,
  quotaRefreshing = false,
  onRefreshQuota,
  entries,
  isStreaming,
  tokenRate,
  sculptureAdvanceSignal,
  onRunCompact,
  gitEnabled = true,
  gitIncludeUntracked = true,
  gitRefreshSignal = 0,
  onGitMutated,
  width = null,
}) => {
  const { locale, tr } = useI18n();
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [activeSculpture, setActiveSculpture] = useState<SculptureSpec | null>(null);

  useEffect(() => {
    if (activeTab === 'usage' || activeTab === 'scope') {
      onRefreshQuota({ minAgeMs: 15_000 });
    }
  }, [activeTab, onRefreshQuota]);

  useEffect(() => {
    if (activeTab !== 'usage') return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [activeTab, quotaData?.fetchedAt]);

  const handleManualQuotaRefresh = useCallback(() => {
    onRefreshQuota({ force: true });
  }, [onRefreshQuota]);

  const quotaAgeLabel = useMemo(
    () => formatQuotaAgeLocalized(quotaData?.fetchedAt, nowTick, locale),
    [quotaData?.fetchedAt, nowTick, locale],
  );

  const usagePct = usage.size > 0 ? Math.min(100, (usage.used / usage.size) * 100) : 0;
  const isCompacting = Boolean(usage.compacting);
  const isCompacted = !isCompacting && Boolean(usage.compacted);
  const prevUsagePct =
    usage.previousUsed && (usage.previousSize || usage.size) > 0
      ? Math.min(100, (usage.previousUsed / (usage.previousSize || usage.size)) * 100)
      : null;

  const totals = useMemo(() => (activeTab === 'context' ? entries : []).reduce(
    (acc, entry) => {
      if (entry.kind === 'assistant' && entry.usage) {
        acc.input += entry.usage.inputTokens || 0;
        acc.cached += entry.usage.cachedReadTokens || 0;
        acc.thought += entry.usage.thoughtTokens || 0;
        acc.output += entry.usage.outputTokens || 0;
      }
      if (entry.kind === 'tool') acc.tools += 1;
      return acc;
    },
    { input: 0, cached: 0, thought: 0, output: 0, tools: 0 }
  ), [activeTab, entries]);

  const cacheRatio = totals.input > 0 ? Math.round((totals.cached / totals.input) * 100) : 0;
  const lastTabRef = useRef<NonNullable<InspectorTab>>(activeTab ?? 'scope');
  if (activeTab !== null) {
    lastTabRef.current = activeTab;
  }

  const phase: SidebarMotionPhase = motionPhase ?? (activeTab !== null ? 'open' : 'closed');
  const isClosed = phase === 'closed';
  const isAnimating = phase === 'opening' || phase === 'closing';
  // Keep the departing tab mounted during the brief closing sweep so the pane retracts smoothly instead of flashing empty.
  const displayTab: InspectorTab = activeTab ?? (phase === 'closing' ? lastTabRef.current : null);

  const inspectorStyle = width !== null
    ? ({ '--inspector-custom-w': `${width}px` } as React.CSSProperties)
    : undefined;

  return (
    <aside
      id="inspector-sidebar"
      className="tui-inspector"
      style={inspectorStyle}
      data-open={activeTab !== null}
      data-tab={activeTab || 'closed'}
      data-stage-tab={displayTab || 'closed'}
      data-motion={phase}
      aria-label="Workspace observatory and inspector"
      aria-hidden={isClosed || undefined}
      inert={isClosed || undefined}
    >
      <PaneLock />
      {isAnimating && (
        <div
          key={motionEpoch}
          className="pane-shutter-beam"
          data-side="right"
          data-motion={phase}
          aria-hidden="true"
        />
      )}
      <div className="inspector-stage">
      {displayTab && displayTab !== 'scope' && (
        <div className="inspector-subbar">
          <div className="inspector-tabs">
            {gitEnabled && (
              <button
                type="button"
                className="quiet-link"
                data-active={displayTab === 'diff'}
                onClick={() => onSelectTab('diff')}
              >
                <span className="tty-tab-idx" aria-hidden="true">0:</span>git
              </button>
            )}
            <button
              type="button"
              className="quiet-link"
              data-active={displayTab === 'context'}
              onClick={() => onSelectTab('context')}
            >
              <span className="tty-tab-idx" aria-hidden="true">1:</span>ctx
            </button>
            <button
              type="button"
              className="quiet-link"
              data-active={displayTab === 'usage'}
              onClick={() => onSelectTab('usage')}
            >
              <span className="tty-tab-idx" aria-hidden="true">2:</span>usage
            </button>
            <button
              type="button"
              className="quiet-link"
              data-active={displayTab === 'shortcuts'}
              onClick={() => onSelectTab('shortcuts')}
            >
              <span className="tty-tab-idx" aria-hidden="true">3:</span>keys
            </button>
            {swarm && (
              <button
                type="button"
                className="quiet-link inspector-swarm-tab"
                data-active={displayTab === 'swarm'}
                data-working={swarm.counts.working > 0 ? 'true' : 'false'}
                onClick={() => onSelectTab('swarm')}
                title="Live Swarm status panel"
              >
                <span className="tty-tab-idx" aria-hidden="true">4:</span>
                swarm
                {swarm.counts.working > 0 && (
                  <span className="inspector-swarm-badge">({swarm.counts.working})</span>
                )}
              </button>
            )}
          </div>

          <button
            type="button"
            className="quiet-link"
            onClick={() => onSelectTab('scope')}
            aria-label="Return to observatory"
            title="Back to observatory"
          >
            [×]
          </button>
        </div>
      )}

      <div
        key={displayTab || 'closed'}
        className={`inspector-body${phase === 'open' ? ' tty-buffer-redraw' : ''}`}
        data-mode={displayTab === 'scope' ? 'scope' : 'panel'}
      >
        {displayTab === 'scope' && (
          <>
            {theme === 'arasaka' && (
              <div className="arasaka-hud-sec-label">
                <span>{activeSculpture?.title || 'ARASAKA DECK'}</span>
                <b>{isStreaming ? 'ACTIVE' : activeSculpture?.formula || 'FIELD 01'}</b>
              </div>
            )}
            <PhysicsSculpture
              theme={theme}
              isStreaming={isStreaming}
              advanceSignal={sculptureAdvanceSignal}
              onActiveSpecChange={setActiveSculpture}
            />
            <GeminiPortrait theme={theme} isStreaming={isStreaming} />
            {theme === 'arasaka' && (
              <div className="arasaka-hud-sec-label" style={{ marginTop: 2 }}>
                <span>NEURAL AVATAR</span>
                <b>{isStreaming ? 'SYNC · LIVE' : 'SYNC · IDLE'}</b>
              </div>
            )}
            <TelemetryRail
              theme={theme}
              isStreaming={isStreaming}
              usage={usage}
              quotaData={quotaData}
              quotaRefreshing={quotaRefreshing}
              tokenRate={tokenRate}
              onJumpTab={(t) => onSelectTab(t)}
              onRunCompact={onRunCompact}
              onRefreshQuota={handleManualQuotaRefresh}
            />
          </>
        )}

        {displayTab === 'diff' && (
          gitEnabled ? (
            <GitPanel
              cwd={cwd}
              includeUntracked={gitIncludeUntracked}
              refreshSignal={gitRefreshSignal}
              onGitMutated={() => onGitMutated?.()}
            />
          ) : (
            <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
              {tr('Git features are disabled in Settings (⌘, → Git).', 'Git 功能已在设置中禁用（⌘, → Git）。')}
            </div>
          )
        )}

        {displayTab === 'swarm' && (
          <SwarmSidePanel
            swarm={swarm}
            activeSessionId={activeSessionId}
            onOpenBoard={(seq) => onOpenSwarmBoard?.(seq)}
            onOpenMember={onOpenSwarmMember}
          />
        )}

        {displayTab === 'context' && (
          <>
            <div
              className="context-card tabular"
              data-compacting={isCompacting ? 'true' : undefined}
              data-compacted={isCompacted ? 'true' : undefined}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                <span style={{ color: 'var(--fg-secondary)', fontWeight: 700 }}>
                  {tr('── CONTEXT WINDOW', '── 上下文窗口')}
                </span>
                <span
                  style={{
                    color:
                      theme === 'arasaka'
                        ? 'var(--accent-bright)'
                        : isCompacted
                          ? 'var(--ansi-green)'
                          : 'var(--ansi-cyan)',
                    fontWeight: 700,
                  }}
                >
                  {isCompacting ? tr('COMPACTING…', '压缩中…') : isCompacted ? tr('COMPACTED', '已压缩') : `${usagePct.toFixed(2)}%`}
                </span>
              </div>

              {isCompacting ? (
                <div className="compact-rail compact-rail-drawer" aria-hidden="true">
                  <div className="compact-track">
                    <span className="compact-beam compact-beam-left" />
                    <span className="compact-beam compact-beam-right" />
                    <span className="compact-seam" />
                  </div>
                </div>
              ) : (
                <div
                  className="context-meter-bar"
                  style={{
                    color:
                      theme === 'arasaka'
                        ? 'var(--accent-bright)'
                        : isCompacted
                          ? 'var(--ansi-green)'
                          : 'var(--ansi-cyan)',
                  }}
                >
                  [{isCompacted ? '························' : renderAsciiBar(usagePct, 24)}]
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 11,
                  color: 'var(--fg-muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                <span>
                  {isCompacting
                    ? (usage.previousUsed || usage.used) > 0
                      ? tr(
                          `summarizing ${((usage.previousUsed || usage.used) / 1000).toFixed(1)}k tok…`,
                          `正在摘要 ${((usage.previousUsed || usage.used) / 1000).toFixed(1)}k tok…`,
                        )
                      : tr('summarizing history…', '正在摘要历史记录…')
                    : isCompacted
                      ? prevUsagePct !== null
                        ? tr(`was ${prevUsagePct.toFixed(1)}% · ready`, `原 ${prevUsagePct.toFixed(1)}% · 已就绪`)
                        : tr('checkpoint ready', '检查点就绪')
                      : tr(`${usage.used.toLocaleString()} used`, `已用 ${usage.used.toLocaleString()}`)}
                </span>
                <span>
                  {isCompacting || isCompacted
                    ? tr(`${(usage.size / 1_000_000).toFixed(2)}M limit`, `上限 ${(usage.size / 1_000_000).toFixed(2)}M`)
                    : tr(`${usage.size.toLocaleString()} limit`, `上限 ${usage.size.toLocaleString()}`)}
                </span>
              </div>

              {isCompacted && (
                <div className="context-compacted-note">
                  {tr('Exact token usage updates on your next message.', '精确 Token 占用将在发送下条消息后更新。')}
                </div>
              )}
            </div>

            <div className="context-card tabular" style={{ fontSize: 11.5 }}>
              <div style={{ color: 'var(--fg-secondary)', fontWeight: 700 }}>{tr('── SESSION TELEMETRY', '── 会话统计')}</div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>{tr('input_tokens', '输入 Token')}</span>
                <span>{totals.input.toLocaleString()}</span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>{tr('cached_read', '缓存命中')}</span>
                <span style={{ color: 'var(--ansi-green)' }}>
                  {totals.cached.toLocaleString()} ({cacheRatio}%)
                </span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>{tr('thought_tokens', '思考 Token')}</span>
                <span style={{ color: 'var(--ansi-violet)' }}>{totals.thought.toLocaleString()}</span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>{tr('output_tokens', '输出 Token')}</span>
                <span>{totals.output.toLocaleString()}</span>
              </div>
              <div className="shortcut-row" style={{ borderBottom: 'none' }}>
                <span style={{ color: 'var(--fg-muted)' }}>{tr('tool_calls', '工具调用')}</span>
                <span>{totals.tools}</span>
              </div>
            </div>

            <button
              type="button"
              className="tty-action-secondary"
              disabled={isStreaming || isCompacting}
              onClick={onRunCompact}
            >
              {isCompacting ? tr('COMPACTING CONTEXT…', '正在压缩上下文…') : tr('RUN /compact CHECKPOINT', '执行 /compact 压缩检查点')}
            </button>
          </>
        )}

        {displayTab === 'usage' && (
          <>
            <div className="inspector-quota-head">
              <div className="inspector-quota-title-group">
                <span className="inspector-quota-title">{tr('── QUOTA', '── 配额')}</span>
                {quotaAgeLabel && !quotaRefreshing && (
                  <span className="quota-updated-age" title={quotaData?.fetchedAt}>
                    {quotaAgeLabel}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="tui-copy-btn inspector-quota-refresh"
                onClick={handleManualQuotaRefresh}
                disabled={quotaRefreshing}
              >
                {quotaRefreshing ? (
                  <>
                    <BrailleSpinner /> {tr('SYNCING', '同步中')}
                  </>
                ) : (
                  tr('[↻ REFRESH]', '[↻ 刷新]')
                )}
              </button>
            </div>

            {quotaRefreshing && !quotaData && (
              <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
                <span>
                  <BrailleSpinner /> {tr('querying local Antigravity quota service…', '正在查询本地 Antigravity 配额服务…')}
                </span>
              </div>
            )}

            {quotaData && !quotaData.ok && (
              <div className="tui-system-msg" data-level="error">
                <span>[ERR]</span>
                <span>{quotaData.error || tr('Failed to read quota from agy usage', '无法从 agy usage 读取配额信息')}</span>
              </div>
            )}

            {quotaData?.ok &&
              quotaData.groups.map((group) => (
                <div key={group.name} className="context-card tabular">
                  <div style={{ color: 'var(--fg-primary)', fontWeight: 700, fontSize: 12 }}>
                    {group.name}
                  </div>
                  {group.description && (
                    <div style={{ fontSize: 10.5, color: 'var(--fg-muted)', lineHeight: 1.45 }}>
                      {group.description}
                    </div>
                  )}

                  {group.buckets.map((bucket) => {
                    const pct = Math.max(0, Math.min(100, bucket.remaining_fraction * 100));
                    const barColor =
                      theme === 'arasaka'
                        ? pct <= 15
                          ? 'var(--effort-3)'
                          : pct <= 40
                            ? 'var(--effort-2)'
                            : 'var(--accent-bright)'
                        : pct <= 15
                          ? 'var(--ansi-red)'
                          : pct <= 40
                            ? 'var(--ansi-yellow)'
                            : 'var(--ansi-green)';
                    const resetDate = new Date(bucket.reset_time);
                    const hasReset =
                      !Number.isNaN(resetDate.getTime()) && resetDate.getFullYear() > 1971;
                    return (
                      <div
                        key={bucket.id}
                        style={{
                          paddingTop: 6,
                          borderTop: '1px dashed var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                          <span style={{ color: 'var(--fg-secondary)' }}>{bucket.name}</span>
                          <span style={{ color: barColor, fontWeight: 700 }}>{pct.toFixed(1)}%</span>
                        </div>
                        <div className="context-meter-bar" style={{ color: barColor }}>
                          [{renderAsciiBar(pct, 22)}]
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--fg-dim)' }}>
                          {bucket.description
                            ? bucket.description
                            : hasReset
                              ? tr(`resets ${resetDate.toLocaleString()}`, `重置于 ${resetDate.toLocaleString()}`)
                              : tr('full quota available', '配额充足')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

            {quotaData?.description && (
              <div style={{ fontSize: 10.5, color: 'var(--fg-dim)', lineHeight: 1.5 }}>
                {quotaData.description}
              </div>
            )}
          </>
        )}

        {displayTab === 'shortcuts' && (
          <div className="shortcut-table">
            {SHORTCUTS.map((sc) => (
              <div key={sc.desc} className="shortcut-row">
                <span style={{ color: 'var(--fg-secondary)', paddingRight: 10 }}>{tr(sc.desc, sc.zh)}</span>
                <span className="shortcut-keys">
                  {sc.keys.map((k) => (
                    <span key={k} className="keycap">
                      {k}
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {displayTab && displayTab !== 'scope' && (
        <button
          type="button"
          className="inspector-tps-footer tabular"
          data-phase={tokenRate.phase}
          onClick={() => onSelectTab('scope')}
          title={tr('Return to live throughput monitor', '返回实时吞吐监控视图')}
        >
          <span className="tps-phase-tag">
            <span className="tps-led" data-phase={tokenRate.phase} />
            <span className="inspector-tps-val">{tokenRate.avgTps.toFixed(1)} tok/s</span>
          </span>
          <span className="inspector-tps-meta">
            live {tokenRate.currentTps.toFixed(1)} · pk {Math.round(tokenRate.peakTps)}
          </span>
        </button>
      )}
      </div>
    </aside>
  );
};
