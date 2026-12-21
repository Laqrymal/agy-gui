export interface ThinkingVerb {
  active: string;
  past: string;
}

/**
 * Curated terminal activity verbs (present participle + matching past tense).
 * Blends classic playful terminal verbs with subtle theoretical-physics & craft terms.
 */
export const THINKING_VERBS: readonly ThinkingVerb[] = [
  { active: 'Crunching', past: 'Crunched' },
  { active: 'Pondering', past: 'Pondered' },
  { active: 'Ruminating', past: 'Ruminated' },
  { active: 'Cogitating', past: 'Cogitated' },
  { active: 'Percolating', past: 'Percolated' },
  { active: 'Tinkering', past: 'Tinkered' },
  { active: 'Spelunking', past: 'Spelunked' },
  { active: 'Simmering', past: 'Simmered' },
  { active: 'Untangling', past: 'Untangled' },
  { active: 'Mulling', past: 'Mulled' },
  { active: 'Noodling', past: 'Noodled' },
  { active: 'Brewing', past: 'Brewed' },
  { active: 'Sifting', past: 'Sifted' },
  { active: 'Chiseling', past: 'Chiseled' },
  { active: 'Puzzling', past: 'Puzzled' },
  { active: 'Conjuring', past: 'Conjured' },
  { active: 'Distilling', past: 'Distilled' },
  { active: 'Synthesizing', past: 'Synthesized' },
  { active: 'Crystallizing', past: 'Crystallized' },
  { active: 'Coalescing', past: 'Coalesced' },
  { active: 'Weaving', past: 'Wove' },
  { active: 'Unfurling', past: 'Unfurled' },
  { active: 'Contemplating', past: 'Contemplated' },
  { active: 'Dissecting', past: 'Dissected' },
  { active: 'Orchestrating', past: 'Orchestrated' },
  { active: 'Formulating', past: 'Formulated' },
  { active: 'Triangulating', past: 'Triangulated' },
  { active: 'Sculpting', past: 'Sculpted' },
  { active: 'Unpacking', past: 'Unpacked' },
  { active: 'Probing', past: 'Probed' },
  { active: 'Charting', past: 'Charted' },
  { active: 'Sketching', past: 'Sketched' },
  { active: 'Iterating', past: 'Iterated' },
  { active: 'Marinating', past: 'Marinated' },
  { active: 'Deciphering', past: 'Deciphered' },
  { active: 'Assembling', past: 'Assembled' },
  // Theoretical physics & math craft verbs
  { active: 'Renormalizing', past: 'Renormalized' },
  { active: 'Diagonalizing', past: 'Diagonalized' },
  { active: 'Perturbing', past: 'Perturbed' },
  { active: 'Symmetrizing', past: 'Symmetrized' },
  { active: 'Commuting', past: 'Commuted' },
  { active: 'Integrating', past: 'Integrated' },
  { active: 'Factorizing', past: 'Factorized' },
  { active: 'Annealing', past: 'Annealed' },
  { active: 'Resonating', past: 'Resonated' },
  { active: 'Propagating', past: 'Propagated' },
  { active: 'Calibrating', past: 'Calibrated' },
  { active: 'Harmonizing', past: 'Harmonized' },
  { active: 'Extrapolating', past: 'Extrapolated' },
  { active: 'Quantizing', past: 'Quantized' },
  { active: 'Converging', past: 'Converged' },
  { active: 'Reconciling', past: 'Reconciled' },
];

/**
 * Arasaka corporate cyberdeck activity verbs (active only in the ARASAKA theme).
 */
export const ARASAKA_THINKING_VERBS: readonly ThinkingVerb[] = [
  { active: 'Decrypting', past: 'Decrypted' },
  { active: 'Breaching', past: 'Breached' },
  { active: 'Routing', past: 'Routed' },
  { active: 'Compiling ICE', past: 'Compiled ICE' },
  { active: 'Scanning ICE', past: 'Scanned ICE' },
  { active: 'Syncing Engram', past: 'Synced Engram' },
  { active: 'Jacking In', past: 'Jacked In' },
  { active: 'Spoofing', past: 'Spoofed' },
  { active: 'Probing Subnet', past: 'Probed Subnet' },
  { active: 'Indexing Mikoshi', past: 'Indexed Mikoshi' },
  { active: 'Tracing', past: 'Traced' },
  { active: 'Uploading Daemon', past: 'Uploaded Daemon' },
  { active: 'Locking Optics', past: 'Locked Optics' },
  { active: 'Overclocking', past: 'Overclocked' },
  { active: 'Hashing', past: 'Hashed' },
  { active: 'Bypassing ICE', past: 'Bypassed ICE' },
  { active: 'Handshaking', past: 'Handshook' },
  { active: 'Decoding', past: 'Decoded' },
  { active: 'Intercepting', past: 'Intercepted' },
  { active: 'Auditing', past: 'Audited' },
  { active: 'Calibrating', past: 'Calibrated' },
  { active: 'Verifying', past: 'Verified' },
  { active: 'Parsing', past: 'Parsed' },
  { active: 'Executing', past: 'Executed' },
  { active: 'Triangulating', past: 'Triangulated' },
  { active: 'Isolating', past: 'Isolated' },
  { active: 'Encrypting', past: 'Encrypted' },
  { active: 'Relaying', past: 'Relayed' },
  { active: 'Linking', past: 'Linked' },
  { active: 'Vectoring', past: 'Vectored' },
  { active: 'Fortifying', past: 'Fortified' },
  { active: 'Synthesizing', past: 'Synthesized' },
  { active: 'Mapping Subnet', past: 'Mapped Subnet' },
  { active: 'Tuning Relic', past: 'Tuned Relic' },
  { active: 'Purging', past: 'Purged' },
  { active: 'Resolving', past: 'Resolved' },
];

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function pickThinkingVerb(avoidActive?: string): ThinkingVerb {
  if (THINKING_VERBS.length <= 1) return THINKING_VERBS[0];
  let pick = THINKING_VERBS[Math.floor(Math.random() * THINKING_VERBS.length)];
  if (avoidActive && pick.active === avoidActive) {
    const idx = THINKING_VERBS.indexOf(pick);
    pick = THINKING_VERBS[(idx + 1) % THINKING_VERBS.length];
  }
  return pick;
}

/** Stable deterministic verb for an existing entry ID (no flicker across renders). */
export function pickVerbForId(id: string, theme?: string): ThinkingVerb {
  const pool = theme === 'arasaka' ? ARASAKA_THINKING_VERBS : THINKING_VERBS;
  return pool[hashSeed(id) % pool.length];
}

export function resolveVerbForTheme(
  verb: ThinkingVerb | undefined,
  id: string,
  theme?: string,
): ThinkingVerb {
  if (theme === 'arasaka') {
    const seed = verb ? `${verb.active}:${id}` : id;
    return ARASAKA_THINKING_VERBS[hashSeed(seed) % ARASAKA_THINKING_VERBS.length];
  }
  return verb ?? pickVerbForId(id);
}

const DEFAULT_ACTIVE_VERB_SET = new Set(THINKING_VERBS.map((v) => `${v.active}…`));

export function mapActiveVerbForTheme(activeVerb: string, theme?: string): string {
  if (theme !== 'arasaka') return activeVerb;
  if (!DEFAULT_ACTIVE_VERB_SET.has(activeVerb)) return activeVerb;
  const mapped = ARASAKA_THINKING_VERBS[hashSeed(activeVerb) % ARASAKA_THINKING_VERBS.length];
  return `${mapped.active}…`;
}

export function formatVerbDuration(ms: number): string {
  const totalSec = Math.max(0.1, ms / 1000);
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.round(totalSec % 60);
  return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
}
