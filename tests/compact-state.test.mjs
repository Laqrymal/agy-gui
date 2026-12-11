import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateReplayedCompactions,
  applyUpdate,
  beginPromptTurn,
  conversation,
  finishTurn,
  isCompactPrompt,
} from '../src/hooks/conversationState.ts';
import { groupTranscriptEntries } from '../src/data/turnFold.ts';

test('isCompactPrompt matches /compact commands and rejects unrelated prompts', () => {
  assert.equal(isCompactPrompt('/compact'), true);
  assert.equal(isCompactPrompt('  /compact  '), true);
  assert.equal(isCompactPrompt('/compact keep sidebar notes'), true);
  assert.equal(isCompactPrompt('/COMPACT\nfocus on tests'), true);
  assert.equal(isCompactPrompt('/compactor'), false);
  assert.equal(isCompactPrompt('please run /compact'), false);
  assert.equal(isCompactPrompt(''), false);
});

test('compact lifecycle tracks running -> completed -> measured post-compact usage', () => {
  let view = conversation('s1', '/repo', 'Test');
  view = applyUpdate(view, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 455_189, size: 1_048_576 },
  });
  assert.equal(view.usage.used, 455_189);

  // Start /compact
  view = beginPromptTurn(view, 1, '/compact', undefined, 1000);
  assert.equal(view.usage.compacting, true);
  assert.equal(view.usage.compacted, false);
  assert.equal(view.activity, 'Compacting context…');
  const runningEntry = view.entries.at(-1);
  assert.equal(runningEntry?.kind, 'compact');
  assert.equal(runningEntry?.compact.status, 'running');
  assert.equal(runningEntry?.compact.beforeUsed, 455_189);

  // During /compact, ACP reports the checkpoint step reading the old 456k context.
  view = applyUpdate(view, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 456_632, size: 1_048_576 },
  });
  assert.equal(view.usage.compacting, true);
  assert.equal(view.usage.compacted, false);
  const updatedRunning = view.entries.at(-1);
  assert.equal(updatedRunning?.kind, 'compact');
  assert.equal(updatedRunning?.compact.beforeUsed, 456_632);

  // Finish /compact cleanly
  view = finishTurn(view, {
    stopReason: 'end_turn',
    usage: { outputTokens: 3839 },
  });
  assert.equal(view.turn, null);
  assert.equal(view.usage.compacting, false);
  assert.equal(view.usage.compacted, true);
  assert.equal(view.usage.used, 0);
  assert.equal(view.usage.previousUsed, 456_632);
  const doneEntry = view.entries.at(-1);
  assert.equal(doneEntry?.kind, 'compact');
  assert.equal(doneEntry?.compact.status, 'completed');
  assert.equal(doneEntry?.compact.summaryTokens, 3839);
  assert.equal(doneEntry?.compact.afterUsed, undefined);

  // A late stale usage_update arriving while idle does not undo compacted state
  view = applyUpdate(view, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 456_632, size: 1_048_576 },
  });
  assert.equal(view.usage.compacted, true);
  assert.equal(view.usage.used, 0);

  // Next user prompt starts and reports real post-compaction usage
  view = beginPromptTurn(view, 2, 'Continue work', undefined, 5000);
  assert.equal(view.usage.compacted, true);
  view = applyUpdate(view, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 39_754, size: 1_048_576 },
  });
  assert.equal(view.usage.compacted, false);
  assert.equal(view.usage.used, 39_754);
  const measuredEntry = view.entries.find((e) => e.kind === 'compact');
  assert.equal(measuredEntry?.kind, 'compact');
  assert.equal(measuredEntry?.compact.afterUsed, 39_754);
  assert.equal(measuredEntry?.compact.afterSize, 1_048_576);
});

test('cancelled and failed /compact restore real usage without marking compacted', () => {
  let view = conversation('s1', '/repo', 'Test');
  view = applyUpdate(view, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 300_000, size: 1_048_576 },
  });

  // Cancelled
  view = beginPromptTurn(view, 1, '/compact', undefined, 1000);
  view = finishTurn(view, { stopReason: 'cancelled' });
  assert.equal(view.usage.compacting, false);
  assert.equal(view.usage.compacted, false);
  assert.equal(view.usage.used, 300_000);
  const cancelledEntry = view.entries.at(-1);
  assert.equal(cancelledEntry?.kind, 'compact');
  assert.equal(cancelledEntry?.compact.status, 'cancelled');

  // Error
  view = beginPromptTurn(view, 2, '/compact', undefined, 2000);
  view = finishTurn(view, { stopReason: 'error', errorMessage: 'Upstream timeout' });
  assert.equal(view.usage.compacting, false);
  assert.equal(view.usage.compacted, false);
  assert.equal(view.usage.used, 300_000);
  const errEntry = view.entries.at(-1);
  assert.equal(errEntry?.kind, 'compact');
  assert.equal(errEntry?.compact.status, 'error');
  assert.equal(errEntry?.compact.detail, 'Upstream timeout');
});

test('annotateReplayedCompactions marks historical /compact turns and trailing compacted usage', () => {
  // Trailing /compact in replayed session -> sets usage.compacted = true
  let trailing = conversation('s1', '/repo', 'Replayed');
  trailing = applyUpdate(trailing, {
    sessionId: 's1',
    update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Hello' } },
  });
  trailing = applyUpdate(trailing, {
    sessionId: 's1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } },
  });
  trailing = applyUpdate(trailing, {
    sessionId: 's1',
    update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '/compact' } },
  });
  trailing = applyUpdate(trailing, {
    sessionId: 's1',
    update: { sessionUpdate: 'usage_update', used: 420_000, size: 1_048_576 },
  });
  trailing = annotateReplayedCompactions(finishTurn(trailing));
  assert.equal(trailing.usage.compacted, true);
  assert.equal(trailing.usage.previousUsed, 420_000);
  assert.equal(trailing.entries.at(-1)?.kind, 'compact');

  // Non-trailing /compact followed by more turns -> adds replayed receipt but keeps current usage
  let mid = conversation('s2', '/repo', 'Mid');
  mid = applyUpdate(mid, {
    sessionId: 's2',
    update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '/compact' } },
  });
  mid = applyUpdate(mid, {
    sessionId: 's2',
    update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Next' } },
  });
  mid = applyUpdate(mid, {
    sessionId: 's2',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done' } },
  });
  mid = applyUpdate(mid, {
    sessionId: 's2',
    update: { sessionUpdate: 'usage_update', used: 45_000, size: 1_048_576 },
  });
  mid = annotateReplayedCompactions(finishTurn(mid));
  assert.equal(mid.usage.compacted, undefined);
  assert.equal(mid.usage.used, 45_000);
  assert.equal(mid.entries.filter((e) => e.kind === 'compact').length, 1);
});

test('groupTranscriptEntries never hides compact entries inside a turn_process fold', () => {
  const entries = [
    { id: 'u1', kind: 'user', text: '/compact', timestamp: 1 },
    {
      id: 'cmp1',
      kind: 'compact',
      compact: { status: 'completed', startedAt: 1, completedAt: 2 },
    },
    { id: 't1', kind: 'thought', text: 'Checking', startedAt: 1, completedAt: 2 },
    { id: 'a1', kind: 'assistant', text: 'Checkpoint saved.', startedAt: 2, completedAt: 3 },
  ];
  const nodes = groupTranscriptEntries(entries, { isStreaming: false });
  assert.equal(nodes.some((n) => n.kind === 'turn_process'), false);
  assert.equal(nodes.some((n) => n.kind === 'entry' && n.entry.kind === 'compact'), true);
});
