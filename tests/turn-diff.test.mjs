import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildToolTurnDiff, buildUnifiedLineDiff } from '../src/data/turnDiff.ts';

test('buildUnifiedLineDiff emits minimal unified hunks for modified, added, and deleted files', () => {
  const modified = buildUnifiedLineDiff(
    'src/app.ts',
    'line 1\nline 2\nline 3\nline 4\nline 5\n',
    'line 1\nline 2\nline 3 edited\nline 4\nline 5\n'
  );
  assert.ok(modified);
  assert.equal(modified.status, 'M');
  assert.equal(modified.additions, 1);
  assert.equal(modified.deletions, 1);
  assert.match(modified.diff, /^--- a\/src\/app\.ts\n\+\+\+ b\/src\/app\.ts\n@@ -1,5 \+1,5 @@/m);
  assert.match(modified.diff, /^-line 3\n\+line 3 edited$/m);

  const added = buildUnifiedLineDiff('notes.md', '', 'hello\nworld\n');
  assert.ok(added);
  assert.equal(added.status, 'A');
  assert.equal(added.additions, 2);
  assert.equal(added.deletions, 0);
  assert.match(added.diff, /^--- \/dev\/null\n\+\+\+ b\/notes\.md/m);

  const deleted = buildUnifiedLineDiff('old.txt', 'bye\n', '');
  assert.ok(deleted);
  assert.equal(deleted.status, 'D');
  assert.equal(deleted.additions, 0);
  assert.equal(deleted.deletions, 1);
  assert.match(deleted.diff, /^--- a\/old\.txt\n\+\+\+ \/dev\/null/m);

  assert.equal(buildUnifiedLineDiff('same.txt', 'x\n', 'x\n'), null);
});

test('buildToolTurnDiff aggregates only the latest prompt, merges repeated edits, skips failed tools, and normalizes paths', () => {
  const entries = [
    { id: 'u1', kind: 'user', text: 'First prompt', timestamp: 1 },
    {
      id: 't0',
      kind: 'tool',
      tool: {
        toolCallId: 'c0',
        name: 'edit_file',
        title: 'old.ts',
        status: 'completed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/old.ts', oldText: 'a\n', newText: 'b\n' }],
        startedAt: 1,
      },
    },
    { id: 'u2', kind: 'user', text: 'Second prompt', timestamp: 2 },
    {
      id: 't1',
      kind: 'tool',
      tool: {
        toolCallId: 'c1',
        name: 'edit_file',
        title: 'main.ts',
        status: 'completed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/src/main.ts', oldText: 'a\nb\n', newText: 'a\nc\n' }],
        startedAt: 2,
      },
    },
    {
      id: 't2',
      kind: 'tool',
      tool: {
        toolCallId: 'c2',
        name: 'edit_file',
        title: 'main.ts',
        status: 'completed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/src/main.ts', oldText: 'a\nc\n', newText: 'a\nd\ne\n' }],
        startedAt: 3,
      },
    },
    {
      id: 't3',
      kind: 'tool',
      tool: {
        toolCallId: 'c3',
        name: 'edit_file',
        title: 'failed.ts',
        status: 'failed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/failed.ts', oldText: 'x\n', newText: 'y\n' }],
        startedAt: 4,
      },
    },
    {
      id: 't4',
      kind: 'tool',
      tool: {
        toolCallId: 'c4',
        name: 'write_file',
        title: 'reverted.ts',
        status: 'completed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/reverted.ts', oldText: 'same\n', newText: 'temp\n' }],
        startedAt: 5,
      },
    },
    {
      id: 't5',
      kind: 'tool',
      tool: {
        toolCallId: 'c5',
        name: 'write_file',
        title: 'reverted.ts',
        status: 'completed',
        outputParts: [{ type: 'diff', path: '/workspace/demo/reverted.ts', oldText: 'temp\n', newText: 'same\n' }],
        startedAt: 6,
      },
    },
  ];

  const diff = buildToolTurnDiff(entries, '/workspace/demo');
  assert.ok(diff);
  assert.equal(diff.source, 'tool');
  assert.equal(diff.files.length, 1);
  assert.equal(diff.files[0].path, 'src/main.ts');
  assert.equal(diff.files[0].status, 'M');
  assert.equal(diff.totalAdditions, 2);
  assert.equal(diff.totalDeletions, 1);
});

test('workspace diffs require confirmation that an edit was applied', () => {
  for (const status of ['cancelled', 'unconfirmed', 'pending', 'in_progress']) {
    const entry = { kind: 'tool', tool: { status, outputParts: [
      { type: 'diff', path: 'sample.md', oldText: 'before', newText: 'after' },
    ] } };
    assert.equal(buildToolTurnDiff([entry], '/workspace'), null, status);
  }
});

test('a large generated hunk does not exceed the argument stack', () => {
  const diff = buildUnifiedLineDiff('generated.txt', '', 'line\n'.repeat(150_000));
  assert.equal(diff.additions, 150_000);
  assert.ok(diff.diff.endsWith('+line'));
});
