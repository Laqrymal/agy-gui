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

function summarizeLastCompletedTurn(entries: TranscriptEntry[]): {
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

  const sec = Math.max(0.5, genMs / 1000);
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

function getStreamPhase(entries: TranscriptEntry[], isStreaming: boolean): StreamPhase {
  if (!isStreaming) return 'idle';
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'assistant' && e.streaming) return 'output';
    if (e.kind === 'thought' && e.streaming) return 'think';
  }
  return 'wait';
}

export function useTokenRate(
  entries: TranscriptEntry[],
  isStreaming: boolean,
  sessionId: string | null
): TokenRateMetrics {
  const phase = useMemo(() => getStreamPhase(entries, isStreaming), [entries, isStreaming]);
  const agentChars = useMemo(() => getAgentChars(entries), [entries]);

  const initialSummary = useMemo(
    () => summarizeLastCompletedTurn(entries),
    // Seed only when sessionId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId]
  );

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

  // Reset cleanly on session switch
  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      prevSessionIdRef.current = sessionId;
      const summary = summarizeLastCompletedTurn(entriesRef.current);
      lastSampledCharsRef.current = agentCharsRef.current;
      turnStartCharsRef.current = agentCharsRef.current;
      deltasRef.current = [];
      turnActiveMsRef.current = 0;
      peakRef.current = summary.peakTps;
      samplesRef.current = summary.samples;
      tailDecayTicksRef.current = 0;
      setMetrics({
        currentTps: 0,
        avgTps: summary.avgTps,
        peakTps: summary.peakTps,
        turnTokens: summary.tokens,
        phase: phaseRef.current,
        samples: summary.samples,
      });
    }
  }, [sessionId]);

  // Track streaming start/stop transitions
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = isStreaming;

    if (isStreaming && !wasStreaming) {
      // New turn streaming started
      const baseChars = agentCharsRef.current;
      turnStartCharsRef.current = baseChars;
      lastSampledCharsRef.current = baseChars;
      deltasRef.current = [];
      turnActiveMsRef.current = 0;
      peakRef.current = 0;
      tailDecayTicksRef.current = 0;
      // Add a small visual separator gap in the sparkline if there was previous data
      samplesRef.current = [...samplesRef.current.slice(2), 0, 0];
      setMetrics((prev) => ({
        ...prev,
        currentTps: 0,
        avgTps: 0,
        peakTps: 0,
        turnTokens: 0,
        phase: phaseRef.current,
        samples: samplesRef.current,
      }));
    } else if (!isStreaming && wasStreaming) {
      // Turn finished: keep decaying tail for 4 ticks (1s) so drop to 0 is visible, then freeze
      tailDecayTicksRef.current = 4;
      const summary = summarizeLastCompletedTurn(entriesRef.current);
      const finalTokens =
        summary.tokens > 0
          ? summary.tokens
          : Math.round(Math.max(0, agentCharsRef.current - turnStartCharsRef.current) / CHARS_PER_TOKEN);
      const activeSec = Math.max(0.4, turnActiveMsRef.current / 1000);
      const finalAvg =
        finalTokens > 0 ? Number((finalTokens / activeSec).toFixed(1)) : summary.avgTps;
      const finalPeak = Math.max(peakRef.current, finalAvg);
      peakRef.current = finalPeak;

      setMetrics((prev) => ({
        ...prev,
        avgTps: finalAvg,
        peakTps: Number(finalPeak.toFixed(1)),
        turnTokens: finalTokens,
        phase: 'idle',
      }));
    }
  }, [isStreaming]);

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
