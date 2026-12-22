/**
 * Walks every state of specs/GymOutbox.tla, taking each step with the real
 * completion, outbox and import code on a real (in-memory) repository, and
 * checks after each step that the code landed where the spec says it should.
 */
import { describe, expect, it } from 'vitest';
import { MemoryGymRepository, type MemoryData } from '../db/memoryRepository.js';
import type { OutboxRow } from '../db/repository.js';
import { importHistory, parseHistory } from '../importer.js';
import { claimNext, recordResult } from '../outbox.js';
import { completeWorkout, completionKey } from '../workouts.js';

const WORKOUTS = ['w1', 'w2'];
const HASHES = ['h1', 'h2'];
const MAX_ATTEMPTS = 3;
const NOW = new Date('2026-12-01T08:00:00.000Z');
/** Reachable states TLC reports for GymOutbox.cfg, which uses the same constants. */
const TLC_DISTINCT_STATES = 1024;

type WorkoutState = {
  completed: boolean;
  enqueued: number;
  status: 'none' | OutboxRow['status'];
  attempts: number;
  due: boolean;
  claimed: boolean;
};
type ImportState = { runs: number; copies: number };
type Model = {
  workouts: Record<string, WorkoutState>;
  imports: Record<string, ImportState>;
};

/** A spec state together with a real database that should match it. */
type Node = {
  model: Model;
  data: MemoryData;
  /** The row each live sender was handed; the database only knows the lease. */
  held: Record<string, OutboxRow | undefined>;
};

type Action = {
  name: string;
  enabled(model: Model): boolean;
  /** What the spec says changes. */
  expected(model: Model): void;
  /** The same step in the real code, against `node.data`; returns the data afterwards. */
  run(node: Node): Promise<MemoryData>;
};

/** A tiny but valid v1 export, different for each hash. */
function exportFor(hash: string): unknown {
  return {
    version: 1,
    program: { id: 'p', title: 'Weekly', locked: true, updatedAt: '2026-01-01T00:00:00.000Z' },
    categories: [{ id: 'c', programId: 'p', name: 'Push', sortOrder: 0 }],
    programExercises: [{ id: 'e', categoryId: 'c', name: 'Bench press', sortOrder: 0 }],
    sessions: [
      {
        id: `session-${hash}`,
        programId: 'p',
        date: '2026-01-02',
        startedAt: '2026-01-02T00:00:00.000Z',
        endedAt: '2026-01-02T01:00:00.000Z',
      },
    ],
    setEntries: [
      {
        id: `set-${hash}`,
        sessionId: `session-${hash}`,
        programExerciseId: 'e',
        weight: 60,
        reps: 5,
        sortOrder: 0,
        createdAt: '2026-01-02T00:10:00.000Z',
      },
    ],
  };
}

const PLANS = Object.fromEntries(HASHES.map((hash) => [hash, parseHistory(exportFor(hash))]));

function rowsFor(data: MemoryData, workout: string): OutboxRow[] {
  return data.outbox.filter((row) => row.idempotency_key === completionKey(workout));
}

async function inRepo(
  data: MemoryData,
  work: (repo: MemoryGymRepository) => Promise<void>,
): Promise<MemoryData> {
  const repo = new MemoryGymRepository(data);
  await work(repo);
  return repo.snapshot();
}

function setNextAttempt(data: MemoryData, workout: string, at: Date): void {
  for (const row of rowsFor(data, workout)) row.next_attempt_at = at.toISOString();
}

function workoutActions(w: string): Action[] {
  const complete = (node: Node, already: boolean) =>
    inRepo(node.data, async (repo) => {
      const result = await repo.transaction((tx) => completeWorkout(tx, w, NOW.toISOString()));
      expect(result.alreadyCompleted).toBe(already);
      expect(result.event?.idempotency_key).toBe(completionKey(w));
    });
  const report = (node: Node, row: OutboxRow, error: string | null) =>
    inRepo(node.data, async (repo) => {
      await recordResult(repo, row, error, NOW, MAX_ATTEMPTS);
    });

  return [
    {
      name: `Complete(${w})`,
      enabled: (m) => !m.workouts[w].completed,
      expected: (m) => {
        Object.assign(m.workouts[w], { completed: true, status: 'pending', due: true });
        m.workouts[w].enqueued += 1;
      },
      run: (node) => complete(node, false),
    },
    {
      name: `CompleteAgain(${w})`,
      enabled: (m) => m.workouts[w].completed,
      expected: () => undefined,
      run: (node) => complete(node, true),
    },
    {
      name: `Claim(${w})`,
      enabled: (m) => m.workouts[w].status === 'pending' && m.workouts[w].due,
      expected: (m) => Object.assign(m.workouts[w], { due: false, claimed: true }),
      run: (node) => {
        // The longest-due row goes first, so make that this one.
        setNextAttempt(node.data, w, new Date(NOW.getTime() - 1));
        return inRepo(node.data, async (repo) => {
          const row = await claimNext(repo, NOW);
          expect(row?.idempotency_key).toBe(completionKey(w));
          node.held[w] = row!;
        });
      },
    },
    {
      name: `Succeed(${w})`,
      enabled: (m) => m.workouts[w].status === 'pending' && m.workouts[w].claimed,
      expected: (m) => {
        Object.assign(m.workouts[w], { status: 'delivered', claimed: false, due: false });
        m.workouts[w].attempts += 1;
      },
      run: (node) => report(node, node.held[w]!, null),
    },
    {
      name: `Fail(${w})`,
      enabled: (m) => m.workouts[w].status === 'pending' && m.workouts[w].claimed,
      expected: (m) => {
        const state = m.workouts[w];
        state.attempts += 1;
        state.status = state.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
        Object.assign(state, { claimed: false, due: false });
      },
      run: (node) => report(node, node.held[w]!, 'HTTP 500'),
    },
    ...[null, 'HTTP 500'].map((error): Action => ({
      name: `StaleResult(${w}, ${error ?? 'ok'})`,
      enabled: (m) => m.workouts[w].attempts > 0,
      expected: () => undefined,
      run: (node) => {
        const [row] = rowsFor(node.data, w);
        return report(node, { ...row, attempts: row.attempts - 1 }, error);
      },
    })),
    {
      name: `TimePasses(${w})`,
      enabled: (m) => m.workouts[w].status === 'pending' && !m.workouts[w].due,
      expected: (m) => Object.assign(m.workouts[w], { due: true }),
      run: async (node) => {
        // Moving one row's date back is the same as time passing for that row alone.
        setNextAttempt(node.data, w, NOW);
        return node.data;
      },
    },
  ];
}

function importActions(h: string): Action[] {
  const run = (node: Node, already: boolean) =>
    inRepo(node.data, async (repo) => {
      const result = await repo.transaction((tx) =>
        importHistory(tx, PLANS[h], NOW.toISOString()),
      );
      expect(result.alreadyImported).toBe(already);
      expect(result.importedWorkouts).toBe(already ? 0 : 1);
    });
  return [
    {
      name: `Import(${h})`,
      enabled: (m) => m.imports[h].runs === 0,
      expected: (m) => {
        m.imports[h].runs += 1;
        m.imports[h].copies += 1;
      },
      run: (node) => run(node, false),
    },
    {
      name: `ImportAgain(${h})`,
      enabled: (m) => m.imports[h].runs > 0,
      expected: () => undefined,
      run: (node) => run(node, true),
    },
  ];
}

/** Reads the spec's variables back out of the database. */
function observe(data: MemoryData, claimed: (workout: string) => boolean): Model {
  return {
    workouts: Object.fromEntries(
      WORKOUTS.map((w) => {
        const rows = rowsFor(data, w);
        const row = rows.at(0);
        return [
          w,
          {
            completed: data.workouts.find((item) => item.id === w)!.completed_at !== null,
            enqueued: rows.length,
            status: row?.status ?? 'none',
            attempts: row?.attempts ?? 0,
            due: row?.status === 'pending' && row.next_attempt_at <= NOW.toISOString(),
            claimed: claimed(w),
          },
        ];
      }),
    ),
    imports: Object.fromEntries(
      HASHES.map((h) => [
        h,
        {
          runs: data.importRuns.filter((run) => run.source_hash === PLANS[h].sourceHash).length,
          copies: data.sets.filter((set) => set.workout_id === `session-${h}`).length,
        },
      ]),
    ),
  };
}

function checkInvariants(model: Model): void {
  for (const state of Object.values(model.workouts)) {
    // NoDuplicateOutboxEvents
    expect(state.enqueued).toBeLessThanOrEqual(1);
    // CompletedImpliesOutboxEnqueued
    expect(state.completed).toBe(state.enqueued > 0);
    expect(state.completed).toBe(state.status !== 'none');
    // FailedOnlyAfterMaxAttempts
    if (state.status === 'failed') expect(state.attempts).toBe(MAX_ATTEMPTS);
  }
  for (const state of Object.values(model.imports)) {
    // IdempotentImport
    expect(state.copies).toBeLessThanOrEqual(1);
    expect(state.copies).toBe(state.runs);
  }
}

/** DeliveredIsTerminal, which is about a step rather than a state. */
function checkStep(before: Model, after: Model): void {
  for (const w of WORKOUTS) {
    if (before.workouts[w].status === 'delivered') {
      expect(after.workouts[w]).toEqual(before.workouts[w]);
    }
  }
}

async function initialNode(): Promise<Node> {
  const at = NOW.toISOString();
  const data = await inRepo(new MemoryGymRepository().snapshot(), (repo) =>
    repo.transaction(async (tx) => {
      for (const id of WORKOUTS) {
        await tx.insertWorkout({
          id,
          template_id: null,
          name: 'Workout',
          workout_date: '2026-12-01',
          started_at: at,
          completed_at: null,
          notes: null,
          deleted_at: null,
          created_at: at,
          updated_at: at,
        });
      }
    }),
  );
  return { model: observe(data, () => false), data, held: {} };
}

describe('GymOutbox.tla against the real code', () => {
  it('matches the spec on every transition of every reachable state', async () => {
    const actions = [...WORKOUTS.flatMap(workoutActions), ...HASHES.flatMap(importActions)];
    const start = await initialNode();
    checkInvariants(start.model);

    const seen = new Set([JSON.stringify(start.model)]);
    const taken = new Set<string>();
    const queue = [start];
    for (let node = queue.shift(); node; node = queue.shift()) {
      for (const action of actions) {
        if (!action.enabled(node.model)) continue;
        taken.add(action.name);

        const expected = structuredClone(node.model);
        action.expected(expected);
        const branch = structuredClone(node);
        const data = await action.run(branch);
        const actual = observe(data, (w) => expected.workouts[w].claimed);

        expect(actual, action.name).toEqual(expected);
        checkInvariants(actual);
        checkStep(node.model, actual);

        const key = JSON.stringify(actual);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ model: actual, data, held: branch.held });
      }
    }

    expect(taken.size).toBe(actions.length);
    expect(seen.size).toBe(TLC_DISTINCT_STATES);
  }, 60_000);
});
