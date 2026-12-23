import { afterEach, describe, expect, it } from 'vitest';
import { logWorkout, startTestApp, STORAGES, type Json, type TestApp } from './helpers.js';

const bench = {
  exercise_name: 'Bench press',
  target_weight: 82.5,
  target_reps: 8,
  target_sets: 3,
  target_rpe: 8.5,
  notes: 'Pause the first rep',
  source: 'liftwright',
};
const row = { exercise_name: 'Barbell row', target_weight: 70, target_reps: 10, target_sets: 4 };

describe.each(STORAGES)('progression targets (%s)', (storage) => {
  let app: TestApp;
  afterEach(() => app.close());

  const names = async () =>
    (await app.call('GET', '/api/targets')).body.targets.map((item: Json) => item.exercise_name);

  it('creates a target, then replaces it whatever the casing', async () => {
    app = await startTestApp(storage);
    const first = await app.call('PUT', '/api/targets', bench);
    expect(first.status).toBe(200);
    expect(first.body.target).toMatchObject(bench);

    const second = await app.call('PUT', '/api/targets', {
      exercise_name: 'BENCH PRESS',
      target_weight: 85,
      target_reps: 6,
      target_sets: 3,
    });
    expect(second.body.target).toMatchObject({
      id: first.body.target.id,
      target_weight: 85,
      target_rpe: null,
      notes: null,
    });
    expect(await names()).toEqual(['BENCH PRESS']);
  });

  it('upserts in bulk, as a bare list or wrapped', async () => {
    app = await startTestApp(storage);
    expect((await app.call('POST', '/api/targets/bulk', [bench, row])).body.targets).toHaveLength(2);
    expect((await app.call('POST', '/api/targets/bulk', { targets: [row] })).status).toBe(200);
    expect(await names()).toEqual(['Barbell row', 'Bench press']);
  });

  it('saves none of a bulk update when one target is bad', async () => {
    app = await startTestApp(storage);
    const reply = await app.call('POST', '/api/targets/bulk', [bench, { ...row, target_reps: 0 }]);
    expect(reply.status).toBe(400);
    expect(reply.body.error).toContain('targets[1]: target_reps');
    expect(await names()).toEqual([]);
  });

  it('shows the target next to the exercise history', async () => {
    app = await startTestApp(storage);
    await app.call('PUT', '/api/targets', bench);
    const untrained = await app.call('GET', '/api/exercises/bench%20press/history');
    expect(untrained.body).toMatchObject({ sessions: [], records: null, target: bench });

    await logWorkout(app, [['Bench press', 80, 8]], { workout_date: '2026-11-01' });
    await logWorkout(app, [['Bench press', 80, 9]], { workout_date: '2026-11-08' });
    const { body } = await app.call('GET', '/api/exercises/BENCH%20press/history');
    expect(body.exercise_name).toBe('Bench press');
    expect(body.target.target_weight).toBe(82.5);
    expect(body.sessions.map((item: Json) => item.workout_date)).toEqual([
      '2026-11-08',
      '2026-11-01',
    ]);
    expect(body.recent_sets.map((item: Json) => item.reps)).toEqual([9, 8]);

    const limited = await app.call('GET', '/api/exercises/bench%20press/history?limit=1');
    expect(limited.body.sessions).toHaveLength(1);
  });

  it('requires the secret for writes once one is configured', async () => {
    app = await startTestApp(storage, { liftwrightApiSecret: 'test-secret' });
    const put = (headers?: Record<string, string>) =>
      app.call('PUT', '/api/targets', bench, headers);

    expect((await put()).status).toBe(401);
    expect((await put({ Authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await put({ 'X-Liftwright-Secret': 'test-secret-and-more' })).status).toBe(401);
    expect((await app.call('POST', '/api/targets/bulk', [bench])).status).toBe(401);
    expect(await names()).toEqual([]);

    expect((await put({ Authorization: 'Bearer test-secret' })).status).toBe(200);
    const bulk = await app.call('POST', '/api/targets/bulk', [row], {
      'X-Liftwright-Secret': 'test-secret',
    });
    expect(bulk.status).toBe(200);
    expect(await names()).toEqual(['Barbell row', 'Bench press']);
  });
});
