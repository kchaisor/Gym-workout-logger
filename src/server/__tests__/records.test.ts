import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { estimatedOneRepMax } from '../records.js';
import { logWorkout, startTestApp, STORAGES, type Json, type TestApp } from './helpers.js';

describe('estimatedOneRepMax', () => {
  it.each([
    [100, 1, 100],
    [100, 10, 133.33],
    [80, 8, 101.33],
    [60, 30, 120],
    [100, 0, 0],
    [0, 12, 0],
  ])('%d kg × %d is %d', (weight, reps, expected) => {
    expect(estimatedOneRepMax(weight, reps)).toBe(expected);
  });
});

describe.each(STORAGES)('GET /api/prs (%s)', (storage) => {
  let app: TestApp;
  beforeEach(async () => {
    app = await startTestApp(storage);
  });
  afterEach(() => app.close());

  const prs = async (): Promise<Json[]> => (await app.call('GET', '/api/prs')).body.prs;

  it('finds each kind of record in different sets', async () => {
    await logWorkout(app, [['Bench press', 100, 1], ['Bench press', 90, 6], ['Bench press', 60, 15]], {
      workout_date: '2026-11-01',
    });
    const [bench] = await prs();
    expect(bench.best_weight).toMatchObject({ value: 100, reps: 1, achieved_on: '2026-11-01' });
    expect(bench.best_estimated_1rm).toMatchObject({ value: 108, weight_kg: 90, reps: 6 });
    expect(bench.best_set_volume).toMatchObject({ value: 900, weight_kg: 60, reps: 15 });
  });

  it('breaks weight ties by reps, and exact ties by who got there first', async () => {
    const later = await logWorkout(app, [['Squat', 100, 5], ['Squat', 100, 3]], {
      workout_date: '2026-11-08',
    });
    // Logged afterwards, but for an earlier day.
    const earlier = await logWorkout(app, [['Squat', 100, 5]], { workout_date: '2026-11-01' });

    const [squat] = await prs();
    for (const kind of ['best_weight', 'best_estimated_1rm', 'best_set_volume']) {
      expect(squat[kind]).toMatchObject({ set_id: earlier.setIds[0], achieved_on: '2026-11-01' });
    }

    await app.call('PATCH', `/api/sets/${later.setIds[1]}`, { reps: 6 });
    expect((await prs())[0].best_weight).toMatchObject({ reps: 6, set_id: later.setIds[1] });
  });

  it('treats names that differ only in case or spacing as one exercise', async () => {
    await logWorkout(app, [['Bench press', 80, 5], ['  bench  PRESS ', 85, 5]]);
    const records = await prs();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ exercise_name: 'Bench press', best_weight: { value: 85 } });
  });

  it('ignores sets with no reps', async () => {
    await logWorkout(app, [['Deadlift', 200, 0], ['Deadlift', 180, 1]]);
    expect((await prs())[0].best_weight.value).toBe(180);
  });

  it('drops deleted sets and workouts, and counts them again after undo', async () => {
    const workout = await logWorkout(app, [['Bench press', 80, 5], ['Bench press', 90, 5]]);
    const best = async () => (await prs())[0]?.best_weight.value;

    await app.call('DELETE', `/api/sets/${workout.setIds[1]}`);
    expect(await best()).toBe(80);
    await app.call('POST', `/api/sets/${workout.setIds[1]}/restore`);
    expect(await best()).toBe(90);

    await app.call('DELETE', `/api/workouts/${workout.id}`);
    expect(await prs()).toEqual([]);
    await app.call('POST', `/api/workouts/${workout.id}/restore`);
    expect(await best()).toBe(90);
  });

  describe('records announced on completion', () => {
    const complete = async (id: string) =>
      (await app.call('POST', `/api/workouts/${id}/complete`)).body.summary.personal_records;

    it('names only what beats every other workout', async () => {
      const first = await logWorkout(app, [['Bench press', 80, 8]]);
      expect(await complete(first.id)).toEqual([
        expect.objectContaining({ type: 'weight', value: 80, previous_value: null }),
        expect.objectContaining({ type: 'estimated_1rm', value: 101.33, previous_value: null }),
        expect.objectContaining({ type: 'set_volume', value: 640, previous_value: null }),
      ]);

      const heavier = await logWorkout(app, [['bench press', 90, 3]]);
      expect(await complete(heavier.id)).toEqual([
        {
          exercise_name: 'Bench press',
          type: 'weight',
          value: 90,
          previous_value: 80,
          weight_kg: 90,
          reps: 3,
          set_id: heavier.setIds[0],
        },
      ]);
    });

    it('does not call a tie a record', async () => {
      await logWorkout(app, [['Row', 70, 8]]);
      const same = await logWorkout(app, [['Row', 70, 8]]);
      expect(await complete(same.id)).toEqual([]);
    });

    it('compares against live sets only', async () => {
      const old = await logWorkout(app, [['Row', 100, 5]]);
      const next = await logWorkout(app, [['Row', 80, 5], ['Row', 120, 5]]);
      await app.call('DELETE', `/api/sets/${old.setIds[0]}`);
      await app.call('DELETE', `/api/sets/${next.setIds[1]}`);
      const records = await complete(next.id);
      expect(records.map((item: Json) => [item.value, item.previous_value])).toEqual([
        [80, null],
        [93.33, null],
        [400, null],
      ]);
    });
  });
});
