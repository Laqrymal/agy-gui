import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupTranscriptEntries } from '../src/data/turnFold.ts';

function user(id, text = 'prompt') {
  return { id, kind: 'user', text, timestamp: 1000 };
}

function thought(id, startedAt = 1100, completedAt = 1500) {
  return { id, kind: 'thought', text: 'thinking...', startedAt, completedAt, streaming: false };
}

function tool(id, name, status = 'completed', extra = {}) {
  return {
    id,
    kind: 'tool',
    tool: {
      toolCallId: id,
      name,
      title: name,
      status,
      outputParts: [],
      startedAt: 1200,
      completedAt: 1800,
      ...extra,
    },
  };
}

function assistant(id, text = 'answer') {
  return { id, kind: 'assistant', text, startedAt: 2000, completedAt: 2200, streaming: false };
}

describe('groupTranscriptEntries', () => {
  it('keeps the active streaming turn unfolded and folds completed turns', () => {
    const entries = [
      user('u1', 'First prompt'),
      thought('th1'),
      tool('t1', 'read_file'),
      assistant('a1', 'Intermediate update'),
      tool('t2', 'edit_file'),
      tool('t3', 'run_command'),
      assistant('a2', 'Final response 1'),
      {
        id: 'diff1',
        kind: 'turn_diff',
        cwd: '/tmp',
        diff: { capturedAt: 2500, files: [], totalAdditions: 0, totalDeletions: 0 },
      },
      user('u2', 'Second prompt (still streaming)'),
      thought('th2'),
      tool('t4', 'read_file'),
      assistant('a3', 'Streaming answer...'),
    ];

    // While turn 2 is streaming, turn 1 folds and turn 2 stays unfolded
    const streamingNodes = groupTranscriptEntries(entries, { isStreaming: true });
    assert.deepEqual(
      streamingNodes.map((n) => (n.kind === 'turn_process' ? n.id : n.entry.id)),
      ['u1', 'turn-process:u1', 'a2', 'diff1', 'u2', 'th2', 't4', 'a3']
    );

    const turn1Fold = streamingNodes[1];
    assert.equal(turn1Fold.kind, 'turn_process');
    assert.equal(turn1Fold.entries.length, 5);
    assert.equal(turn1Fold.summary.toolCount, 3);
    assert.equal(turn1Fold.summary.failedToolCount, 0);
    assert.deepEqual(turn1Fold.summary.toolNames, ['Read', 'Edit', 'Bash']);
    assert.equal(turn1Fold.summary.thoughtCount, 1);
    assert.equal(turn1Fold.summary.assistantStepCount, 1);

    // Once streaming finishes, turn 2 folds automatically too
    const finishedNodes = groupTranscriptEntries(entries, { isStreaming: false });
    assert.deepEqual(
      finishedNodes.map((n) => (n.kind === 'turn_process' ? n.id : n.entry.id)),
      ['u1', 'turn-process:u1', 'a2', 'diff1', 'u2', 'turn-process:u2', 'a3']
    );
  });

  it('folds even a single tool call between prompt and response and tracks failures', () => {
    const entries = [
      user('u1'),
      tool('t1', 'run_command', 'failed'),
      assistant('a1', 'Command failed'),
    ];
    const nodes = groupTranscriptEntries(entries, { isStreaming: false });
    assert.deepEqual(
      nodes.map((n) => (n.kind === 'turn_process' ? n.id : n.entry.id)),
      ['u1', 'turn-process:u1', 'a1']
    );
    assert.equal(nodes[1].kind, 'turn_process');
    assert.equal(nodes[1].summary.toolCount, 1);
    assert.equal(nodes[1].summary.failedToolCount, 1);
  });

  it('does not double-wrap a lone thought or split a contiguous assistant+image response', () => {
    const loneThought = [user('u1'), thought('th1'), assistant('a1')];
    assert.deepEqual(
      groupTranscriptEntries(loneThought, { isStreaming: false }).map((n) =>
        n.kind === 'turn_process' ? n.id : n.entry.id
      ),
      ['u1', 'th1', 'a1']
    );

    const inlineImageReply = [
      user('u1'),
      assistant('a1', 'Part 1'),
      { id: 'img1', kind: 'image', src: 'data:image/png;base64,AA==', name: 'plot.png' },
      assistant('a2', 'Part 2'),
    ];
    assert.deepEqual(
      groupTranscriptEntries(inlineImageReply, { isStreaming: false }).map((n) =>
        n.kind === 'turn_process' ? n.id : n.entry.id
      ),
      ['u1', 'a1', 'img1', 'a2']
    );
  });

  it('keeps turns with unresolved permissions or no response unfolded', () => {
    const pendingPerm = [
      user('u1'),
      tool('t1', 'run_command'),
      {
        id: 'p1',
        kind: 'permission',
        permission: {
          requestId: 'r1',
          sessionId: 's1',
          toolCall: { name: 'run_command' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        },
      },
      assistant('a1', 'Waiting'),
    ];
    assert.deepEqual(
      groupTranscriptEntries(pendingPerm, { isStreaming: false }).map((n) =>
        n.kind === 'turn_process' ? n.id : n.entry.id
      ),
      ['u1', 't1', 'p1', 'a1']
    );

    const noResponse = [
      user('u1'),
      { id: 'plan1', kind: 'plan', steps: [{ content: 'Step 1', status: 'completed' }] },
    ];
    assert.deepEqual(
      groupTranscriptEntries(noResponse, { isStreaming: false }).map((n) =>
        n.kind === 'turn_process' ? n.id : n.entry.id
      ),
      ['u1', 'plan1']
    );
  });
});
