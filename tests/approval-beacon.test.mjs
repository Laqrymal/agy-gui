import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginPromptTurn,
  conversation,
  finishTurn,
  hasPendingPermission,
} from '../src/hooks/conversationState.ts';

test('hasPendingPermission tracks unresolved permissions only while a turn is active', () => {
  assert.equal(hasPendingPermission(undefined), false);

  let view = conversation('s1', '/repo', 'Approval test');
  assert.equal(hasPendingPermission(view), false);

  view = beginPromptTurn(view, 1, 'Run a command');
  assert.equal(hasPendingPermission(view), false);

  // Add an unresolved permission entry
  view = {
    ...view,
    entries: [
      ...view.entries,
      {
        id: 'perm_1',
        kind: 'permission',
        permission: {
          requestId: '1',
          sessionId: 's1',
          toolCall: { title: 'run_command' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        },
      },
    ],
  };
  assert.equal(hasPendingPermission(view), true);

  // Add a second permission and resolve only the first -> still awaiting approval
  view = {
    ...view,
    entries: [
      ...view.entries.map((e) =>
        e.kind === 'permission' && e.permission.requestId === '1'
          ? {
              ...e,
              permission: {
                ...e.permission,
                resolved: { optionId: 'allow', optionName: 'Allow', kind: 'allow_once' },
              },
            }
          : e,
      ),
      {
        id: 'perm_2',
        kind: 'permission',
        permission: {
          requestId: '2',
          sessionId: 's1',
          toolCall: { title: 'write_file' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        },
      },
    ],
  };
  assert.equal(hasPendingPermission(view), true);

  // Finishing the turn cancels any remaining unresolved permission -> no longer awaiting approval
  view = finishTurn(view, { stopReason: 'end_turn' });
  assert.equal(hasPendingPermission(view), false);
});
