import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUpdate,
  conversation,
  finishStreamingEntries,
  finishTurn,
} from '../src/hooks/conversationState.ts';
import {
  evictInactiveSessions,
  insertQueuedPrompt,
  MAX_CACHED_SESSIONS,
  nextSwarmOnSessionChange,
  shouldFallbackSessionLoad,
} from '../src/hooks/useAcpClient.ts';
import {
  computeTokenRateTransition,
  getStreamPhase,
  summarizeLastCompletedTurn,
  TPS_GRAPH_SAMPLES,
} from '../src/hooks/useTokenRate.ts';
import { nextPresenceStep } from '../src/hooks/usePresence.ts';
import { buildCopyTexPayload, escapeHtml } from '../src/data/copyTex.ts';
import { groupTranscriptEntries } from '../src/data/turnFold.ts';

describe('conversationState streaming closure, usage stamping, and permission cleanup', () => {
  it('closes intermediate assistant entries when tool calls, thoughts, plans, or images follow', () => {
    let view = conversation('s1', '/repo', 'Test');
    view = applyUpdate(view, {
      update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Run checks' } },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Checking files...' } },
    });

    assert.equal(view.entries.at(-1)?.kind, 'assistant');
    assert.equal(view.entries.at(-1)?.streaming, true);
    assert.equal(getStreamPhase(view.entries, true), 'output');

    // Tool call arrives -> prior assistant must close streaming and receive completedAt
    view = applyUpdate(view, {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc1',
        name: 'read_file',
        title: 'read_file',
        status: 'in_progress',
      },
    });
    const firstAssistant = view.entries.find((e) => e.kind === 'assistant');
    assert.ok(firstAssistant && firstAssistant.kind === 'assistant');
    assert.equal(firstAssistant.streaming, false);
    assert.equal(typeof firstAssistant.completedAt, 'number');
    // During tool run, stream phase must report 'wait', not 'output'
    assert.equal(getStreamPhase(view.entries, true), 'wait');

    // Final assistant chunk after tool completion
    view = applyUpdate(view, {
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc1',
        status: 'completed',
      },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All good.' } },
    });
    assert.equal(getStreamPhase(view.entries, true), 'output');

    // Plan update closes an open assistant entry
    view = applyUpdate(view, {
      update: {
        sessionUpdate: 'plan',
        entries: [{ content: 'Step 1', status: 'completed' }],
      },
    });
    const assistantsBeforeFinal = view.entries.filter((e) => e.kind === 'assistant');
    assert.equal(assistantsBeforeFinal.length, 2);
    assert.ok(assistantsBeforeFinal.every((e) => e.streaming === false));

    // New assistant followed by thought closes the open assistant too
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Verifying...' } },
    });
    assert.equal(getStreamPhase(view.entries, true), 'think');
    assert.ok(
      view.entries
        .filter((e) => e.kind === 'assistant')
        .every((e) => e.streaming === false)
    );
  });

  it('stamps result.usage only once on the final assistant segment of the current turn', () => {
    let view = conversation('s1', '/repo', 'Usage test');
    view = applyUpdate(view, {
      update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Turn 1' } },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 1' } },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'tool_call', toolCallId: 't1', name: 'read_file', status: 'completed' },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 2' } },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'tool_call', toolCallId: 't2', name: 'edit_file', status: 'completed' },
    });
    view = applyUpdate(view, {
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 3' } },
    });

    const finished = finishTurn(view, {
      stopReason: 'end_turn',
      usage: { inputTokens: 1000, outputTokens: 250, thoughtTokens: 50 },
    });

    const assistants = finished.entries.filter((e) => e.kind === 'assistant');
    assert.equal(assistants.length, 3);
    assert.equal(assistants[0].usage, undefined);
    assert.equal(assistants[1].usage, undefined);
    assert.deepEqual(assistants[2].usage, { inputTokens: 1000, outputTokens: 250, thoughtTokens: 50 });
    assert.equal(assistants[2].stopReason, 'end_turn');

    // summarizeLastCompletedTurn must report 300 tokens (1x), not 900 (3x)
    const summary = summarizeLastCompletedTurn(finished.entries);
    assert.equal(summary.tokens, 300);

    // A subsequent turn with no assistant must not overwrite turn 1's usage
    let turn2 = applyUpdate(finished, {
      update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Turn 2' } },
    });
    turn2 = applyUpdate(turn2, {
      update: { sessionUpdate: 'tool_call', toolCallId: 't3', name: 'run_command', status: 'failed' },
    });
    const finishedTurn2 = finishTurn(turn2, {
      stopReason: 'error',
      usage: { outputTokens: 999 },
    });
    const t1Final = finishedTurn2.entries.filter((e) => e.kind === 'assistant').at(-1);
    assert.deepEqual(t1Final?.usage, { inputTokens: 1000, outputTokens: 250, thoughtTokens: 50 });
  });

  it('cancels unresolved permission entries on error, disconnect, or generic finishTurn', () => {
    const base = {
      ...conversation('s1', '/repo', 'Perm test'),
      turn: 7,
      entries: [
        { id: 'u1', kind: 'user', text: 'Do thing', timestamp: 1000 },
        {
          id: 'a1',
          kind: 'assistant',
          text: 'Asking permission...',
          streaming: true,
          startedAt: 1010,
        },
        {
          id: 'perm_r1',
          kind: 'permission',
          permission: {
            requestId: 'r1',
            sessionId: 's1',
            toolCall: { name: 'run_command' },
            options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
          },
        },
      ],
    };

    // Closing streaming entries before permission leaves assistant closed
    const closedBeforePerm = finishStreamingEntries(base.entries);
    assert.equal(closedBeforePerm[1].kind === 'assistant' && closedBeforePerm[1].streaming, false);

    // Error finishTurn (stopReason: 'error') resolves the pending permission as cancelled
    const onError = finishTurn(base, { stopReason: 'error' });
    const permOnError = onError.entries.find((e) => e.kind === 'permission');
    assert.ok(permOnError && permOnError.kind === 'permission');
    assert.equal(permOnError.permission.resolved?.cancelled, true);
    assert.equal(permOnError.permission.resolved?.optionName, 'Cancelled');

    // Disconnect finishTurn (no stopReason) also resolves pending permission
    const onDisconnect = finishTurn(base);
    const permOnDisconnect = onDisconnect.entries.find((e) => e.kind === 'permission');
    assert.ok(permOnDisconnect && permOnDisconnect.kind === 'permission');
    assert.equal(permOnDisconnect.permission.resolved?.cancelled, true);

    // Resolved permission no longer blocks turn folding when a final reply exists
    const foldable = finishTurn({
      ...base,
      entries: [
        ...base.entries,
        { id: 'a2', kind: 'assistant', text: 'Aborted', streaming: true, startedAt: 1020 },
      ],
    }, { stopReason: 'error' });
    const grouped = groupTranscriptEntries(foldable.entries, { isStreaming: false });
    assert.ok(grouped.some((n) => n.kind === 'turn_process'));
  });
});

describe('useAcpClient state helpers', () => {
  it('preserves FIFO order for multiple steered prompts ahead of queued prompts', () => {
    const q1 = { id: 'q1', text: 'Normal 1', attachments: [], queuedAt: 1 };
    const q2 = { id: 'q2', text: 'Normal 2', attachments: [], queuedAt: 2 };
    const s1 = { id: 's1', text: 'Steer A', attachments: [], queuedAt: 3, steering: true };
    const s2 = { id: 's2', text: 'Steer B', attachments: [], queuedAt: 4, steering: true };
    const q3 = { id: 'q3', text: 'Normal 3', attachments: [], queuedAt: 5 };

    let list = [];
    list = insertQueuedPrompt(list, q1);
    list = insertQueuedPrompt(list, q2);
    list = insertQueuedPrompt(list, s1);
    list = insertQueuedPrompt(list, s2);
    list = insertQueuedPrompt(list, q3);

    assert.deepEqual(
      list.map((i) => i.id),
      ['s1', 's2', 'q1', 'q2', 'q3']
    );
  });

  it('falls back to session_new when session_load fails with no loaded active session', () => {
    const emptyCache = new Map();
    // Reconnect or delete-fallback wedge: visibleId is set, but not in cache
    assert.equal(shouldFallbackSessionLoad('session_load', 'dead-session', emptyCache), true);
    // Cold startup: visibleId is empty
    assert.equal(shouldFallbackSessionLoad('session_load', '', emptyCache), true);
    // Switching from a valid loaded session to a failing session must NOT fall back to session_new
    const loadedCache = new Map([['alive-session', conversation('alive-session', '/repo', 'Alive')]]);
    assert.equal(shouldFallbackSessionLoad('session_load', 'alive-session', loadedCache), false);
    // Non-load actions never trigger session_load fallback
    assert.equal(shouldFallbackSessionLoad('session_new', '', emptyCache), false);
  });

  it('keeps swarm snapshot intact when navigating to a worker in the same swarm', () => {
    const snapshot = {
      swarmId: 'sw-1',
      title: 'Audit',
      updatedAt: 1000,
      members: [
        { name: 'coordinator', conversationId: 'c-coord', role: 'coordinator', state: 'working', phase: '', wakeMode: '', model: '', workspaceMode: '', killed: false, lastReadSeq: 0, waitSince: 0 },
        { name: 'worker-1', conversationId: 'c-worker-1', role: 'worker', state: 'working', phase: '', wakeMode: '', model: '', workspaceMode: '', killed: false, lastReadSeq: 0, waitSince: 0 },
      ],
      posts: [],
      counts: { working: 2, waiting: 0, stopped: 0, killed: 0, totalPosts: 0 },
    };

    assert.equal(nextSwarmOnSessionChange(snapshot, 'c-worker-1'), snapshot);
    assert.equal(nextSwarmOnSessionChange(snapshot, 'c-unrelated'), null);
    assert.equal(nextSwarmOnSessionChange(snapshot, ''), null);
  });

  it('evicts oldest inactive sessions beyond MAX_CACHED_SESSIONS while preserving protected and streaming ones', () => {
    const cache = new Map();
    const total = MAX_CACHED_SESSIONS + 5;
    for (let i = 0; i < total; i++) {
      const c = conversation(`s-${i}`, '/repo', `Session ${i}`);
      if (i === 1) c.turn = 42; // streaming session must never be evicted
      cache.set(c.id, c);
    }

    const protectedIds = new Set(['s-0', `s-${total - 1}`]); // s-0 is unread/protected
    const evicted = evictInactiveSessions(cache, MAX_CACHED_SESSIONS, protectedIds);

    assert.equal(cache.size, MAX_CACHED_SESSIONS);
    assert.deepEqual(evicted, ['s-2', 's-3', 's-4', 's-5', 's-6']);
    assert.equal(cache.has('s-0'), true);
    assert.equal(cache.has('s-1'), true);
    assert.equal(cache.has(`s-${total - 1}`), true);
  });
});

describe('useTokenRate session-switch spike prevention', () => {
  it('switches from a streaming session to an idle session without applying 0.4s turn-end spike', () => {
    const idleSessionBEntries = [
      { id: 'u1', kind: 'user', text: 'Question', timestamp: 1000 },
      {
        id: 'a1',
        kind: 'assistant',
        text: 'Long completed answer',
        streaming: false,
        startedAt: 1000,
        completedAt: 11_000, // 10 seconds -> 1000 tokens = 100.0 tok/s
        usage: { outputTokens: 1000, thoughtTokens: 0 },
      },
    ];

    const transition = computeTokenRateTransition({
      prevSessionId: 'session-A',
      sessionId: 'session-B',
      wasStreaming: true,
      isStreaming: false,
      entries: idleSessionBEntries,
      agentChars: 21,
      turnStartChars: 0,
      turnActiveMs: 0,
      prevPeak: 85,
      prevSamples: Array(TPS_GRAPH_SAMPLES).fill(40),
      phase: 'idle',
    });

    assert.equal(transition.kind, 'session_switch');
    assert.equal(transition.tailDecayTicks, 0);
    assert.ok(transition.metrics);
    // Must match Session B's true 100.0 tok/s, NOT 1000 / 0.4 = 2500.0 tok/s!
    assert.equal(transition.metrics.turnTokens, 1000);
    assert.equal(transition.metrics.avgTps, 100);
    assert.equal(transition.metrics.peakTps, 128);
    assert.equal(transition.metrics.currentTps, 0);
  });

  it('still computes turn-finished decay when streaming stops on the same session', () => {
    const entries = [
      { id: 'u1', kind: 'user', text: 'Q', timestamp: 1000 },
      {
        id: 'a1',
        kind: 'assistant',
        text: 'Answer',
        streaming: false,
        startedAt: 1000,
        completedAt: 3000,
        usage: { outputTokens: 200 },
      },
    ];

    const transition = computeTokenRateTransition({
      prevSessionId: 'session-A',
      sessionId: 'session-A',
      wasStreaming: true,
      isStreaming: false,
      entries,
      agentChars: 6,
      turnStartChars: 0,
      turnActiveMs: 2000,
      prevPeak: 90,
      prevSamples: Array(TPS_GRAPH_SAMPLES).fill(50),
      phase: 'idle',
    });

    assert.equal(transition.kind, 'stream_end');
    assert.equal(transition.tailDecayTicks, 4);
    assert.equal(transition.metrics?.avgTps, 100);
    assert.equal(transition.metrics?.peakTps, 100);
  });

  it('does not fabricate absurd throughput speeds for instantaneously replayed history turns', () => {
    const replayedEntries = [
      { id: 'u1', kind: 'user', text: 'Yes, remove that.', timestamp: 1000 },
      {
        id: 'a1',
        kind: 'assistant',
        text: 'x'.repeat(1420), // ~374 estimated tokens replayed in 20ms
        streaming: false,
        startedAt: 1000,
        completedAt: 1020,
      },
    ];

    const transition = computeTokenRateTransition({
      prevSessionId: null,
      sessionId: 'replayed-session',
      wasStreaming: false,
      isStreaming: false,
      entries: replayedEntries,
      agentChars: 1420,
      turnStartChars: 0,
      turnActiveMs: 0,
      prevPeak: 0,
      prevSamples: Array(TPS_GRAPH_SAMPLES).fill(0),
      phase: 'idle',
    });

    assert.equal(transition.metrics?.avgTps, 0);
    assert.equal(transition.metrics?.peakTps, 0);
    assert.equal(transition.metrics?.turnTokens, Math.round(1420 / 3.8));
  });
});

describe('usePresence StrictMode and mid-transition resilience', () => {
  it('reschedules enter timer after StrictMode unmount/remount or enterMs change', () => {
    // Initial mount with open=true starts in phase='entering'
    const pass1 = nextPresenceStep(true, 'entering', false, 175, 135);
    assert.deepEqual(pass1, { type: 'timer', nextPhase: 'open', delayMs: 175 });

    // StrictMode cleanup cancels pass1's timer; pass2 runs with same open=true, phase='entering'
    const pass2 = nextPresenceStep(true, 'entering', false, 175, 135);
    assert.deepEqual(pass2, { type: 'timer', nextPhase: 'open', delayMs: 175 });

    // Mid-transition enterMs change reschedules instead of stalling
    const changedEnterMs = nextPresenceStep(true, 'entering', false, 220, 135);
    assert.deepEqual(changedEnterMs, { type: 'timer', nextPhase: 'open', delayMs: 220 });

    // Once open, settles to idle
    assert.deepEqual(nextPresenceStep(true, 'open', false, 175, 135), { type: 'idle' });

    // Closing transitions open -> exiting -> timer(closed)
    assert.deepEqual(nextPresenceStep(false, 'open', false, 175, 135), { type: 'set', phase: 'exiting' });
    assert.deepEqual(nextPresenceStep(false, 'exiting', false, 175, 135), { type: 'timer', nextPhase: 'closed', delayMs: 135 });
    // Mid-exit exitMs change reschedules cleanly instead of leaking mounted=true
    assert.deepEqual(nextPresenceStep(false, 'exiting', false, 175, 90), { type: 'timer', nextPhase: 'closed', delayMs: 90 });
    assert.deepEqual(nextPresenceStep(false, 'closed', false, 175, 135), { type: 'idle' });
  });
});

describe('copyTex HTML escaping and multi-range preservation', () => {
  it('escapes HTML special characters in plain text nodes', () => {
    assert.equal(escapeHtml('a < b && c > "d"'), 'a &lt; b &amp;&amp; c &gt; &quot;d&quot;');
  });

  it('escapes TEXT_NODE content and keeps non-KaTeX ranges in buildCopyTexPayload', () => {
    const prevNode = globalThis.Node;
    const prevElement = globalThis.Element;

    class MockElement {
      constructor(tagName, outerHTML, opts = {}) {
        this.nodeType = 1;
        this.tagName = tagName.toUpperCase();
        this.outerHTML = outerHTML;
        this.childNodes = opts.childNodes ?? [];
        this.textContent = opts.textContent ?? '';
        this._attrs = opts.attrs ?? {};
        this._annotation = opts.annotation ?? null;
        this._hasKatex = Boolean(opts.hasKatex);
        this.classList = { contains: () => false };
      }
      closest() {
        return null;
      }
      getAttribute(name) {
        return this._attrs[name] ?? null;
      }
      hasAttribute(name) {
        return name in this._attrs;
      }
      querySelector(sel) {
        if (sel.includes('annotation') && this._annotation !== null) {
          return { textContent: this._annotation };
        }
        return null;
      }
      replaceWith(replacement) {
        if (!this._parent) return;
        const idx = this._parent.childNodes.indexOf(this);
        if (idx >= 0) this._parent.childNodes[idx] = replacement;
      }
    }

    function makeText(text) {
      return { nodeType: 3, textContent: text };
    }

    function makeFragment(children, katexElements = []) {
      const frag = {
        nodeType: 11,
        childNodes: [...children],
        ownerDocument: {
          createTextNode: (t) => makeText(t),
          createElement: (tag) => {
            const el = new MockElement(tag, '');
            el.setAttribute = (k, v) => { el._attrs[k] = v; };
            return el;
          },
        },
        querySelector(sel) {
          if (sel.includes('.katex')) return katexElements[0] ?? null;
          return null;
        },
        querySelectorAll(sel) {
          if (sel === '.katex-display') return [];
          if (sel === '.katex') return katexElements;
          return [];
        },
      };
      for (const ch of frag.childNodes) {
        if (ch instanceof MockElement) ch._parent = frag;
      }
      return frag;
    }

    globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_FRAGMENT_NODE: 11 };
    globalThis.Element = MockElement;

    try {
      const katexEl = new MockElement('span', '<span class="katex">x^2</span>', {
        annotation: 'x^2',
        hasKatex: true,
      });

      const range0 = {
        startContainer: null,
        endContainer: null,
        commonAncestorContainer: null,
        cloneRange() { return this; },
        cloneContents() {
          return makeFragment([makeText('Intro <tag> & ')]);
        },
        toString() {
          return 'Intro <tag> & ';
        },
      };

      const range1 = {
        startContainer: null,
        endContainer: null,
        commonAncestorContainer: null,
        cloneRange() { return this; },
        cloneContents() {
          return makeFragment([makeText('a < b '), katexEl, makeText(' <div>')], [katexEl]);
        },
        toString() {
          return 'a < b x^2 <div>';
        },
      };

      const selection = {
        isCollapsed: false,
        rangeCount: 2,
        getRangeAt(i) { return i === 0 ? range0 : range1; },
      };

      const payload = buildCopyTexPayload(selection);
      assert.ok(payload);
      // Both range 0 (non-KaTeX) and range 1 (with KaTeX) are preserved & HTML-escaped
      assert.equal(
        payload.html,
        'Intro &lt;tag&gt; &amp; a &lt; b <span class="katex">x^2</span> &lt;div&gt;'
      );
      assert.equal(payload.plain, 'Intro <tag> & \na < b $x^2$ <div>');

      // Selection with no KaTeX returns null
      const plainOnly = buildCopyTexPayload({
        isCollapsed: false,
        rangeCount: 1,
        getRangeAt() { return range0; },
      });
      assert.equal(plainOnly, null);
    } finally {
      globalThis.Node = prevNode;
      globalThis.Element = prevElement;
    }
  });
});
