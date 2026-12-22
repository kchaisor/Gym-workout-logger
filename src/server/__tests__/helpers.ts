import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp, type AppOptions } from '../app.js';
import { MemoryGymRepository } from '../db/memoryRepository.js';
import { PgGymRepository } from '../db/pgRepository.js';
import type { GymRepository } from '../db/repository.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export type Storage = GymRepository['storage'];

/** Suites run on both backends when TEST_DATABASE_URL points at a scratch Postgres. */
export const STORAGES: Storage[] = testDatabaseUrl ? ['memory', 'postgres'] : ['memory'];

/** An empty repository; on Postgres it gets its own schema, dropped on close. */
export async function openTestRepository(storage: Storage): Promise<GymRepository> {
  if (storage === 'memory') return new MemoryGymRepository();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  const repo = await PgGymRepository.connect({
    connectionString: testDatabaseUrl,
    options: `-c search_path=${schema}`,
  });
  return {
    storage: repo.storage,
    transaction: (work) => repo.transaction(work),
    close: async () => {
      await repo.close();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}

/** A clock tests can move by hand. */
export class TestClock {
  constructor(private ms = Date.parse('2026-12-01T08:00:00.000Z')) {}
  now = (): Date => new Date(this.ms);
  advance(ms: number): void {
    this.ms += ms;
  }
}

/** Test bodies pick fields off JSON freely; the assertions are what check its shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export type Reply = { status: number; body: Json };

export type TestApp = {
  repo: GymRepository;
  clock: TestClock;
  url: string;
  call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  close(): Promise<void>;
};

/** The real app on a free port. Always close it in afterEach. */
export async function startTestApp(
  storage: Storage = 'memory',
  options: Partial<AppOptions> = {},
): Promise<TestApp> {
  const repo = options.repo ?? (await openTestRepository(storage));
  const clock = new TestClock();
  const server = createApp({ now: clock.now, ...options, repo });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    repo,
    clock,
    url,
    async call(method, path, body, headers = {}) {
      const response = await fetch(url + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await repo.close();
    },
  };
}

export type SetSpec = [exercise: string, weight: number, reps: number];

/** Creates a workout with these sets and returns its id and set ids. */
export async function logWorkout(
  app: TestApp,
  sets: SetSpec[],
  workout: Record<string, unknown> = {},
): Promise<{ id: string; setIds: string[] }> {
  const { body } = await app.call('POST', '/api/workouts', workout);
  const setIds: string[] = [];
  for (const [exercise_name, weight_kg, reps] of sets) {
    // Sets are never logged in the same instant, and their order relies on it.
    app.clock.advance(1_000);
    const reply = await app.call('POST', `/api/workouts/${body.workout.id}/sets`, {
      exercise_name,
      weight_kg,
      reps,
    });
    if (reply.status !== 201) throw new Error(`Could not log set: ${reply.body.error}`);
    setIds.push(reply.body.set.id);
  }
  return { id: body.workout.id, setIds };
}

export function readFixture(name: string): Json {
  const url = new URL(`../../../scripts/fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}
