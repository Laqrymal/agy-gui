import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-swarm-api-test-'));
const prevBrainDir = process.env.AGY_BRAIN_DIR;
process.env.AGY_BRAIN_DIR = fixtureRoot;

const { readSwarmSnapshot, resolveSwarmDir, SwarmWatchManager } = await import('../server/swarm-api.ts');

after(async () => {
  if (prevBrainDir === undefined) delete process.env.AGY_BRAIN_DIR;
  else process.env.AGY_BRAIN_DIR = prevBrainDir;
  await fs.rm(fixtureRoot, { recursive: true, force: true });
});

async function writeSwarmFixture(sessionId, { meta, members, plan, posts }) {
  const dir = path.join(fixtureRoot, sessionId, '.system_generated', 'swarm');
  await fs.mkdir(dir, { recursive: true });
  if (meta) await fs.writeFile(path.join(dir, 'swarm.json'), JSON.stringify(meta));
  if (members) await fs.writeFile(path.join(dir, 'members.json'), JSON.stringify(members));
  if (plan) await fs.writeFile(path.join(dir, 'plan.json'), JSON.stringify(plan));
  if (posts) {
    const lines = posts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join('\n') + '\n';
    await fs.writeFile(path.join(dir, 'board.jsonl'), lines);
  }
  return dir;
}

test('resolveSwarmDir rejects invalid or traversal session IDs', () => {
  assert.equal(resolveSwarmDir(''), null);
  assert.equal(resolveSwarmDir('../etc/passwd'), null);
  assert.equal(resolveSwarmDir('bad/id'), null);
  assert.ok(resolveSwarmDir('12345678-90ab-cdef-1234-567890abcdef'));
});

test('readSwarmSnapshot parses members, states, plan, posts, mentions, and ignores partial JSONL tail', async () => {
  const sessionId = '11111111-2222-3333-4444-555555555555';
  await writeSwarmFixture(sessionId, {
    meta: { version: 1, backend: 'local', swarm_id: 'swarm-alpha', created_at: '2026-12-09T04:40:00Z' },
    members: {
      title: 'Benchmark Pipeline Audit',
      members: {
        coordinator: {
          conversation_id: sessionId,
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          model: 'gemini-3.5-pro',
          workspace_mode: 'inherit',
          killed: false,
          last_read_seq: 3,
          wait_since: 3,
        },
        researcher: {
          conversation_id: 'conv-researcher',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          model: 'gemini-3.5-pro',
          workspace_mode: 'share',
          killed: false,
          last_read_seq: 2,
          wait_since: 0,
        },
        retired: {
          conversation_id: 'conv-retired',
          role: 'worker',
          phase: 'KILLED',
          wake_mode: 'mentions',
          model: 'gemini-3.5-flash',
          workspace_mode: 'inherit',
          killed: true,
          last_read_seq: 1,
          wait_since: 1,
        },
      },
    },
    plan: {
      goal: { title: 'Audit benchmarks', line: 'Verify all benchmark modules and scripts.' },
      tasks: {
        researcher: 'Inspect build pipeline scripts',
        retired: 'Old setup step',
      },
      threads: [
        { id: 't1', title: 'Core Pipeline', goal: 'Validate derivations', tasks: ['researcher'] },
      ],
    },
    posts: [
      { seq: 1, agent: 'coordinator', text: '@researcher please inspect `build.py`.', time: '2026-12-09 04:41:17', kind: 'brief' },
      { seq: 2, agent: 'researcher', text: '@coordinator found sign bug in line 42.', time: '2026-12-09 04:43:05', kind: 'post' },
      '{"seq":3,"agent":"researcher","text":"partial truncated line',
    ],
  });

  const snap = await readSwarmSnapshot(sessionId);
  assert.ok(snap);
  assert.equal(snap.swarmId, 'swarm-alpha');
  assert.equal(snap.title, 'Benchmark Pipeline Audit');
  assert.deepEqual(snap.counts, {
    working: 1,
    waiting: 1,
    stopped: 0,
    killed: 1,
    totalPosts: 2,
  });

  // Coordinator first, then working, then waiting, then killed
  assert.deepEqual(
    snap.members.map((m) => [m.name, m.state]),
    [
      ['coordinator', 'waiting'],
      ['researcher', 'working'],
      ['retired', 'killed'],
    ]
  );
  assert.equal(snap.members[1].task, 'Inspect build pipeline scripts');
  assert.equal(snap.members[1].lastPostSeq, 2);
  assert.deepEqual(snap.posts[0].mentions, ['researcher']);
  assert.deepEqual(snap.posts[1].mentions, ['coordinator']);
  assert.equal(snap.plan?.threads.length, 1);
});

test('SwarmWatchManager emits live snapshots when swarm files appear and change', async () => {
  const sessionId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const manager = new SwarmWatchManager();
  const received = [];

  const unsubscribe = manager.subscribe(sessionId, (snap) => {
    received.push(snap);
  });

  try {
    // Initially no swarm directory -> receives null
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(received.length, 1);
    assert.equal(received[0], null);

    // Create swarm files -> watcher pushes initial live snapshot
    const dir = await writeSwarmFixture(sessionId, {
      meta: { swarm_id: 'swarm-live' },
      members: {
        title: 'Live Swarm',
        members: {
          coordinator: { conversation_id: sessionId, role: 'coordinator', phase: 'RUNNING', wake_mode: 'mentions', killed: false },
          worker1: { conversation_id: 'conv-w1', role: 'worker', phase: 'RUNNING', wake_mode: 'working', killed: false },
        },
      },
      posts: [
        { seq: 1, agent: 'coordinator', text: '@worker1 start task', time: '2026-12-09 05:00:00', kind: 'brief' },
      ],
    });

    const waitFor = async (predicate, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('Timed out waiting for live swarm update');
    };

    await waitFor(() => received.some((s) => s && s.counts.totalPosts === 1 && s.counts.working === 1));

    // Append a new board post and transition worker1 from working -> waiting
    await fs.appendFile(
      path.join(dir, 'board.jsonl'),
      JSON.stringify({ seq: 2, agent: 'worker1', text: '@coordinator done!', time: '2026-12-09 05:01:00', kind: 'post' }) + '\n'
    );
    await fs.writeFile(
      path.join(dir, 'members.json'),
      JSON.stringify({
        title: 'Live Swarm',
        members: {
          coordinator: { conversation_id: sessionId, role: 'coordinator', phase: 'RUNNING', wake_mode: 'mentions', killed: false },
          worker1: { conversation_id: 'conv-w1', role: 'worker', phase: 'RUNNING', wake_mode: 'mentions', killed: false },
        },
      })
    );

    await waitFor(() => {
      const latest = received.at(-1);
      return latest && latest.counts.totalPosts === 2 && latest.counts.working === 0 && latest.counts.waiting === 2;
    });

    const latest = received.at(-1);
    assert.equal(latest.posts.at(-1).text, '@coordinator done!');

    // Updating plan.tasks text and member waitSince with identical counts must still trigger an update
    await fs.writeFile(
      path.join(dir, 'plan.json'),
      JSON.stringify({
        goal: { title: 'Live Swarm', line: 'Goal line' },
        tasks: { worker1: 'First task description' },
        threads: [{ id: 't1', title: 'Thread 1', goal: 'Old goal', tasks: ['worker1'] }],
      })
    );
    await waitFor(() => received.at(-1)?.plan?.tasks?.worker1 === 'First task description');

    await fs.writeFile(
      path.join(dir, 'plan.json'),
      JSON.stringify({
        goal: { title: 'Live Swarm', line: 'Goal line' },
        tasks: { worker1: 'Updated task description' },
        threads: [{ id: 't1', title: 'Thread 1', goal: 'New goal', tasks: ['worker1'] }],
      })
    );
    await waitFor(
      () =>
        received.at(-1)?.plan?.tasks?.worker1 === 'Updated task description' &&
        received.at(-1)?.plan?.threads?.[0]?.goal === 'New goal'
    );
  } finally {
    unsubscribe();
    manager.stop();
  }
});

test('SwarmWatchManager trims sessionId keys and cancels invalid-ID microtask on immediate unsubscribe', async () => {
  const manager = new SwarmWatchManager();
  try {
    let called = false;
    const unsubInvalid = manager.subscribe('../invalid', () => {
      called = true;
    });
    unsubInvalid();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(called, false);

    const sessionId = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
    const u1 = manager.subscribe(`  ${sessionId}  `, () => {});
    const u2 = manager.subscribe(sessionId, () => {});
    assert.equal(manager['watched'].size, 1);
    u1();
    assert.equal(manager['watched'].size, 1);
    u2();
    assert.equal(manager['watched'].size, 0);
  } finally {
    manager.stop();
  }
});
