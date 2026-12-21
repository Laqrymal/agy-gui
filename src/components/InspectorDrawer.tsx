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
  { keys: ['↵'], desc: 'Submit prompt' },
  { keys: ['Shift', '↵'], desc: 'Insert newline' },
  { keys: ['Shift', 'Tab'], desc: 'Cycle mode (Default / Accept / Auto / Plan)' },
  { keys: ['Tab'], desc: 'Accept / command or @ file' },
  { keys: ['Esc'], desc: 'Interrupt stream or close panel' },
  { keys: ['Ctrl', 'O'], desc: 'Toggle all thinking & tool folds' },
  { keys: ['Ctrl', 'R'], desc: 'Toggle Git Diff inspector pane' },
  { keys: ['⌥', 'S'], desc: 'Toggle full-screen live Swarm Board' },
  { keys: ['Ctrl', 'K'], desc: 'Quick-approve active permission' },
  { keys: ['1', '2', '3'], desc: 'Choose permission option' },
  { keys: ['⌘', 'K'], desc: 'Open fzf Command Palette' },
  { keys: ['⌘', 'J'], desc: 'Find and jump to a prompt in this chat' },
  { keys: ['⌘', '⇧', 'Q'], desc: 'Quote selected text or TeX formula' },
  { keys: ['⌘', 'B'], desc: 'Toggle [01] Sessions pane' },
  { keys: ['⌘', 'V'], desc: 'Paste clipboard image into prompt' },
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
    () => formatQuotaAge(quotaData?.fetchedAt, nowTick),
    [quotaData?.fetchedAt, nowTick],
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
              Git features are disabled in Settings (⌘, → Git).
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
                  ── CONTEXT WINDOW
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
                  {isCompacting ? 'COMPACTING…' : isCompacted ? 'COMPACTED' : `${usagePct.toFixed(2)}%`}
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
                      ? `summarizing ${((usage.previousUsed || usage.used) / 1000).toFixed(1)}k tok…`
                      : 'summarizing history…'
                    : isCompacted
                      ? prevUsagePct !== null
                        ? `was ${prevUsagePct.toFixed(1)}% · ready`
                        : 'checkpoint ready'
                      : `${usage.used.toLocaleString()} used`}
                </span>
                <span>
                  {isCompacting || isCompacted
                    ? `${(usage.size / 1_000_000).toFixed(2)}M limit`
                    : `${usage.size.toLocaleString()} limit`}
                </span>
              </div>

              {isCompacted && (
                <div className="context-compacted-note">
                  Exact token usage updates on your next message.
                </div>
              )}
            </div>

            <div className="context-card tabular" style={{ fontSize: 11.5 }}>
              <div style={{ color: 'var(--fg-secondary)', fontWeight: 700 }}>── SESSION TELEMETRY</div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>input_tokens</span>
                <span>{totals.input.toLocaleString()}</span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>cached_read</span>
                <span style={{ color: 'var(--ansi-green)' }}>
                  {totals.cached.toLocaleString()} ({cacheRatio}%)
                </span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>thought_tokens</span>
                <span style={{ color: 'var(--ansi-violet)' }}>{totals.thought.toLocaleString()}</span>
              </div>
              <div className="shortcut-row">
                <span style={{ color: 'var(--fg-muted)' }}>output_tokens</span>
                <span>{totals.output.toLocaleString()}</span>
              </div>
              <div className="shortcut-row" style={{ borderBottom: 'none' }}>
                <span style={{ color: 'var(--fg-muted)' }}>tool_calls</span>
                <span>{totals.tools}</span>
              </div>
            </div>

            <button
              type="button"
              className="tty-action-secondary"
              disabled={isStreaming || isCompacting}
              onClick={onRunCompact}
            >
              {isCompacting ? 'COMPACTING CONTEXT…' : 'RUN /compact CHECKPOINT'}
            </button>
          </>
        )}

        {displayTab === 'usage' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5 }}>
              <span style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>
                ── ACCOUNT QUOTA
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {quotaAgeLabel && !quotaRefreshing && (
                  <span className="quota-updated-age" title={quotaData?.fetchedAt}>
                    {quotaAgeLabel}
                  </span>
                )}
                <button
                  type="button"
                  className="tui-copy-btn"
                  onClick={handleManualQuotaRefresh}
                  disabled={quotaRefreshing}
                >
                  {quotaRefreshing ? (
                    <>
                      <BrailleSpinner /> SYNCING
                    </>
                  ) : (
                    '[↻ REFRESH]'
                  )}
                </button>
              </div>
            </div>

            {quotaRefreshing && !quotaData && (
              <div className="context-card" style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
                <span>
                  <BrailleSpinner /> querying local Antigravity quota service…
                </span>
              </div>
            )}

            {quotaData && !quotaData.ok && (
              <div className="tui-system-msg" data-level="error">
                <span>[ERR]</span>
                <span>{quotaData.error || 'Failed to read quota from agy usage'}</span>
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
                              ? `resets ${resetDate.toLocaleString()}`
                              : 'full quota available'}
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
                <span style={{ color: 'var(--fg-secondary)', paddingRight: 10 }}>{sc.desc}</span>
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
          title="Return to live throughput monitor"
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
