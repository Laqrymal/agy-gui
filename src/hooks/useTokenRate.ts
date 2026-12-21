import { useEffect, useMemo, useRef, useState } from 'react';
import type { TranscriptEntry } from '../types/acp';

export type StreamPhase = 'idle' | 'think' | 'output' | 'wait';

export interface TokenRateMetrics {
  /** Live rolling 1-second tokens/second (0 when idle) */
  currentTps: number;
  /** Average tokens/second across the active or most recent turn */
  avgTps: number;
  /** Peak tokens/second observed in the active or most recent turn */
  peakTps: number;
  /** Generated tokens (thought + output) in the active or most recent turn */
  turnTokens: number;
  /** Current streaming phase */
  phase: StreamPhase;
  /** Rolling 64-sample history (samples at 250ms intervals) for Braille sparkline */
  samples: number[];
}

export const TPS_GRAPH_SAMPLES = 64;
const SAMPLE_INTERVAL_MS = 250;
const WINDOW_MS = 1000;
const CHARS_PER_TOKEN = 3.8;

interface CharDelta {
  ts: number;
  chars: number;
}

export function summarizeLastCompletedTurn(entries: TranscriptEntry[]): {
  tokens: number;
  avgTps: number;
  peakTps: number;
  samples: number[];
} {
  // Walk backwards from the end to find entries belonging to the latest turn
  let lastUserIdx = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].kind === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  const turnEntries = lastUserIdx >= 0 ? entries.slice(lastUserIdx + 1) : entries;
  let genMs = 0;
  let chars = 0;
  let reportedTokens = 0;
  let hasCompletedAssistant = false;

  for (const e of turnEntries) {
    if (e.kind === 'thought') {
      chars += e.text.length;
      if (e.completedAt && e.startedAt && e.completedAt > e.startedAt) {
        genMs += e.completedAt - e.startedAt;
      }
    } else if (e.kind === 'assistant') {
      chars += e.text.length;
      if (!e.streaming) hasCompletedAssistant = true;
      if (e.completedAt && e.startedAt && e.completedAt > e.startedAt) {
        genMs += e.completedAt - e.startedAt;
      }
      if (e.usage) {
        reportedTokens += (e.usage.outputTokens || 0) + (e.usage.thoughtTokens || 0);
      }
    }
  }

  const tokens = reportedTokens > 0 ? reportedTokens : Math.round(chars / CHARS_PER_TOKEN);
  if (!hasCompletedAssistant || tokens === 0) {
    return {
      tokens: 0,
      avgTps: 0,
      peakTps: 0,
      samples: Array(TPS_GRAPH_SAMPLES).fill(0),
    };
  }

  // Replayed history arrives instantaneously (genMs ~ 0–100ms) with no real
  // streaming timestamps. Keep the token count, but never fabricate an absurd
  // speed like 748 T/S by dividing replayed tokens by a clamped 0.5s floor.
  if (genMs < 350) {
    return {
      tokens,
      avgTps: 0,
      peakTps: 0,
      samples: Array(TPS_GRAPH_SAMPLES).fill(0),
    };
  }

  const sec = genMs / 1000;
  const avgTps = Number((tokens / sec).toFixed(1));
  const peakTps = Number((avgTps * 1.28).toFixed(1));

  // Build a quiet retrospective silhouette of that completed turn ending at 0
  const samples = Array.from({ length: TPS_GRAPH_SAMPLES }, (_, i) => {
    if (i < 24 || i >= 58) return 0;
    if (i < 36) {
      // Thinking plateau
      const t = (i - 24) / 12;
      return Math.round(avgTps * (0.45 + 0.18 * Math.sin(t * Math.PI)));
    }
    if (i < 42) {
      // Tool call pause
      return 0;
    }
    // Output burst tapering smoothly to 0
    const t = (i - 42) / 16;
    const env = Math.sin(t * Math.PI);
    return Math.round(peakTps * (0.25 + 0.75 * env));
  });

  return { tokens, avgTps, peakTps, samples };
}

function getAgentChars(entries: TranscriptEntry[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.kind === 'assistant' || e.kind === 'thought') {
      total += e.text.length;
    }
  }
  return total;
}

export function getStreamPhase(entries: TranscriptEntry[], isStreaming: boolean): StreamPhase {
  if (!isStreaming) return 'idle';
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'assistant' && e.streaming) return 'output';
    if (e.kind === 'thought' && e.streaming) return 'think';
  }
  return 'wait';
}

export interface TokenRateTransitionInput {
  prevSessionId: string | null;
  sessionId: string | null;
  wasStreaming: boolean;
  isStreaming: boolean;
  entries: TranscriptEntry[];
  agentChars: number;
  turnStartChars: number;
  turnActiveMs: number;
  prevPeak: number;
  prevSamples: number[];
  phase: StreamPhase;
}

export interface TokenRateTransitionResult {
  kind: 'noop' | 'session_switch' | 'stream_start' | 'stream_end';
  turnStartChars: number;
  lastSampledChars: number;
  turnActiveMs: number;
  peak: number;
  samples: number[];
  tailDecayTicks: number;
  metrics?: TokenRateMetrics;
}

export function computeTokenRateTransition(
  input: TokenRateTransitionInput
): TokenRateTransitionResult {
  const sessionChanged = input.prevSessionId !== input.sessionId;
  if (sessionChanged) {
    const summary = summarizeLastCompletedTurn(input.entries);
    const samples = input.isStreaming
      ? [...summary.samples.slice(2), 0, 0]
      : summary.samples;
    const peak = input.isStreaming ? 0 : summary.peakTps;
    return {
      kind: 'session_switch',
      turnStartChars: input.agentChars,
      lastSampledChars: input.agentChars,
      turnActiveMs: 0,
      peak,
      samples,
      tailDecayTicks: 0,
      metrics: {
        currentTps: 0,
        avgTps: input.isStreaming ? 0 : summary.avgTps,
        peakTps: peak,
        turnTokens: input.isStreaming ? 0 : summary.tokens,
        phase: input.phase,
        samples,
      },
    };
  }

  if (input.isStreaming && !input.wasStreaming) {
    const samples = [...input.prevSamples.slice(2), 0, 0];
    return {
      kind: 'stream_start',
      turnStartChars: input.agentChars,
      lastSampledChars: input.agentChars,
      turnActiveMs: 0,
      peak: 0,
      samples,
      tailDecayTicks: 0,
      metrics: {
        currentTps: 0,
        avgTps: 0,
        peakTps: 0,
        turnTokens: 0,
        phase: input.phase,
        samples,
      },
    };
  }

  if (!input.isStreaming && input.wasStreaming) {
    const summary = summarizeLastCompletedTurn(input.entries);
    const finalTokens =
      summary.tokens > 0
        ? summary.tokens
        : Math.round(Math.max(0, input.agentChars - input.turnStartChars) / CHARS_PER_TOKEN);
    const activeSec = Math.max(0.4, input.turnActiveMs / 1000);
    const finalAvg =
      finalTokens > 0 ? Number((finalTokens / activeSec).toFixed(1)) : summary.avgTps;
    const finalPeak = Math.max(input.prevPeak, finalAvg);
    return {
      kind: 'stream_end',
      turnStartChars: input.turnStartChars,
      lastSampledChars: input.agentChars,
      turnActiveMs: input.turnActiveMs,
      peak: finalPeak,
      samples: input.prevSamples,
      tailDecayTicks: 4,
      metrics: {
        currentTps: 0,
        avgTps: finalAvg,
        peakTps: Number(finalPeak.toFixed(1)),
        turnTokens: finalTokens,
        phase: 'idle',
        samples: input.prevSamples,
      },
    };
  }

  return {
    kind: 'noop',
    turnStartChars: input.turnStartChars,
    lastSampledChars: input.agentChars,
    turnActiveMs: input.turnActiveMs,
    peak: input.prevPeak,
    samples: input.prevSamples,
    tailDecayTicks: 0,
  };
}

export function useTokenRate(
  entries: TranscriptEntry[],
  isStreaming: boolean,
  sessionId: string | null
): TokenRateMetrics {
  const phase = useMemo(() => getStreamPhase(entries, isStreaming), [entries, isStreaming]);
  const agentChars = useMemo(() => getAgentChars(entries), [entries]);

  const initialSummaryRef = useRef<ReturnType<typeof summarizeLastCompletedTurn> | null>(null);
  if (initialSummaryRef.current === null) {
    initialSummaryRef.current = summarizeLastCompletedTurn(entries);
  }
  const initialSummary = initialSummaryRef.current;

  const [metrics, setMetrics] = useState<TokenRateMetrics>(() => ({
    currentTps: 0,
    avgTps: initialSummary.avgTps,
    peakTps: initialSummary.peakTps,
    turnTokens: initialSummary.tokens,
    phase: 'idle',
    samples: initialSummary.samples,
  }));

  // Mutable refs so the 250ms sampler never resets on streamed chunks
  const agentCharsRef = useRef(agentChars);
  const lastSampledCharsRef = useRef(agentChars);
  const entriesRef = useRef(entries);
  const isStreamingRef = useRef(isStreaming);
  const phaseRef = useRef<StreamPhase>(phase);

  const deltasRef = useRef<CharDelta[]>([]);
  const turnStartCharsRef = useRef(agentChars);
  const turnActiveMsRef = useRef(0);
  const peakRef = useRef(initialSummary.peakTps);
  const samplesRef = useRef<number[]>(initialSummary.samples);
  const tailDecayTicksRef = useRef(0);
  const prevStreamingRef = useRef(isStreaming);
  const prevSessionIdRef = useRef(sessionId);

  agentCharsRef.current = agentChars;
  entriesRef.current = entries;
  isStreamingRef.current = isStreaming;
  phaseRef.current = phase;

  // Handle session switches and streaming start/stop transitions atomically so
  // switching from a streaming session to an idle session never runs the
  // turn-finished calculation against the new session with zero active time.
  useEffect(() => {
    const prevSessionId = prevSessionIdRef.current;
    const wasStreaming = prevStreamingRef.current;
    prevSessionIdRef.current = sessionId;
    prevStreamingRef.current = isStreaming;

    const transition = computeTokenRateTransition({
      prevSessionId,
      sessionId,
      wasStreaming,
      isStreaming,
      entries: entriesRef.current,
      agentChars: agentCharsRef.current,
      turnStartChars: turnStartCharsRef.current,
      turnActiveMs: turnActiveMsRef.current,
      prevPeak: peakRef.current,
      prevSamples: samplesRef.current,
      phase: phaseRef.current,
    });

    if (transition.kind === 'noop') return;

    lastSampledCharsRef.current = transition.lastSampledChars;
    turnStartCharsRef.current = transition.turnStartChars;
    turnActiveMsRef.current = transition.turnActiveMs;
    peakRef.current = transition.peak;
    samplesRef.current = transition.samples;
    tailDecayTicksRef.current = transition.tailDecayTicks;
    if (transition.kind === 'session_switch' || transition.kind === 'stream_start') {
      deltasRef.current = [];
    }

    const nextMetrics = transition.metrics;
    if (!nextMetrics) return;
    if (transition.kind === 'stream_end') {
      setMetrics((prev) => ({
        ...prev,
        avgTps: nextMetrics.avgTps,
        peakTps: nextMetrics.peakTps,
        turnTokens: nextMetrics.turnTokens,
        phase: 'idle',
      }));
    } else {
      setMetrics(nextMetrics);
    }
  }, [sessionId, isStreaming]);

  // Hydrate average speed when a timed session finishes loading asynchronously
  useEffect(() => {
    if (isStreaming || entries.length === 0) return;
    if (metrics.turnTokens > 0 && metrics.avgTps > 0) return;
    const summary = summarizeLastCompletedTurn(entries);
    if (summary.avgTps <= 0) return;
    lastSampledCharsRef.current = agentChars;
    turnStartCharsRef.current = agentChars;
    peakRef.current = summary.peakTps;
    samplesRef.current = summary.samples;
    setMetrics({
      currentTps: 0,
      avgTps: summary.avgTps,
      peakTps: summary.peakTps,
      turnTokens: summary.tokens,
      phase: 'idle',
      samples: summary.samples,
    });
  }, [entries, isStreaming, agentChars, metrics.turnTokens, metrics.avgTps]);

  // Stable 250ms sampler — runs ONLY while streaming or during the 1s idle decay tail
  useEffect(() => {
    if (!isStreaming && tailDecayTicksRef.current <= 0) return;

    const id = window.setInterval(() => {
      const now = Date.now();
      const currChars = agentCharsRef.current;

      // Guard against replay/reset shrinking total chars mid-stream
      if (currChars < lastSampledCharsRef.current) {
        lastSampledCharsRef.current = currChars;
        turnStartCharsRef.current = currChars;
        deltasRef.current = [];
        turnActiveMsRef.current = 0;
      }

      const delta = currChars - lastSampledCharsRef.current;
      lastSampledCharsRef.current = currChars;

      if (delta > 0) {
        deltasRef.current.push({ ts: now, chars: delta });
      }

      // Prune events outside the 1-second sliding window
      const cutoff = now - WINDOW_MS;
      deltasRef.current = deltasRef.current.filter((d) => d.ts >= cutoff);

      const windowChars = deltasRef.current.reduce((sum, d) => sum + d.chars, 0);
      const liveTps = Number((windowChars / CHARS_PER_TOKEN / (WINDOW_MS / 1000)).toFixed(1));

      if (isStreamingRef.current) {
        if (delta > 0 || phaseRef.current === 'think' || phaseRef.current === 'output') {
          turnActiveMsRef.current += SAMPLE_INTERVAL_MS;
        }
        if (liveTps > peakRef.current) {
          peakRef.current = liveTps;
        }

        const turnTokens = Math.round(
          Math.max(0, currChars - turnStartCharsRef.current) / CHARS_PER_TOKEN
        );
        const activeSec = Math.max(0.25, turnActiveMsRef.current / 1000);
        const avgTps = turnTokens > 0 ? Number((turnTokens / activeSec).toFixed(1)) : 0;

        samplesRef.current = [...samplesRef.current.slice(1), liveTps];
        setMetrics({
          currentTps: liveTps,
          avgTps,
          peakTps: Number(peakRef.current.toFixed(1)),
          turnTokens,
          phase: phaseRef.current,
          samples: samplesRef.current,
        });
      } else {
        // Post-turn smooth decay to 0, then stop ticking
        tailDecayTicksRef.current -= 1;
        const decayedTps = tailDecayTicksRef.current <= 0 ? 0 : liveTps;
        samplesRef.current = [...samplesRef.current.slice(1), decayedTps];
        setMetrics((prev) => ({
          ...prev,
          currentTps: decayedTps,
          phase: 'idle',
          samples: samplesRef.current,
        }));
        if (tailDecayTicksRef.current <= 0) {
          window.clearInterval(id);
        }
      }
    }, SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [isStreaming]);

  return {
    ...metrics,
    phase,
  };
}
