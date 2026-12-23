import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from '../config.js';
import { MemoryGymRepository } from '../db/memoryRepository.js';
import { APP_BASE } from '../static.js';
import { logWorkout, startTestApp, STORAGES, type Json, type TestApp } from './helpers.js';

describe.each(STORAGES)('API (%s)', (storage) => {
  let app: TestApp;
  beforeEach(async () => {
    app = await startTestApp(storage);
  });
  afterEach(() => app.close());

  it('reports health and which storage is in use', async () => {
    expect(await app.call('GET', '/api/health')).toEqual({
      status: 200,
      body: { ok: true, storage, timestamp: app.clock.now().toISOString() },
    });
  });

  describe('templates', () => {
    const exerciseNames = (template: Json) =>
      template.exercises.map((item: Json) => item.exercise_name);

    it('creates, lists, reads and deletes', async () => {
      const created = await app.call('POST', '/api/templates', {
        name: 'Push',
        exercises: ['Bench press', { exercise_name: 'Dip', default_notes: 'Lean forward' }],
      });
      expect(created.status).toBe(201);
      const { template } = created.body;
      expect(template).toMatchObject({ name: 'Push', sort_order: 0, locked: false });
      expect(exerciseNames(template)).toEqual(['Bench press', 'Dip']);
      expect(template.exercises[1].default_notes).toBe('Lean forward');

      await app.call('POST', '/api/templates', { name: 'Pull' });
      const { body: list } = await app.call('GET', '/api/templates');
      expect(list.templates.map((item: Json) => [item.name, item.sort_order])).toEqual([
        ['Push', 0],
        ['Pull', 1],
      ]);
      const read = await app.call('GET', `/api/templates/${template.id}`);
      expect(read.body).toEqual({ template });

      expect((await app.call('DELETE', `/api/templates/${template.id}`)).status).toBe(200);
      expect((await app.call('GET', `/api/templates/${template.id}`)).status).toBe(404);
      expect((await app.call('DELETE', `/api/templates/${template.id}`)).status).toBe(404);
    });

    it('patches some fields, and replaces everything with PUT', async () => {
      const { body } = await app.call('POST', '/api/templates', {
        name: 'Push',
        exercises: ['Bench press'],
      });
      const url = `/api/templates/${body.template.id}`;

      const patched = await app.call('PATCH', url, { locked: true });
      expect(patched.body.template).toMatchObject({ name: 'Push', locked: true });
      expect(exerciseNames(patched.body.template)).toEqual(['Bench press']);

      expect((await app.call('PUT', url, { name: 'Upper' })).status).toBe(400);
      const put = await app.call('PUT', url, { name: 'Upper', exercises: ['Row', 'Bench press'] });
      expect(put.body.template).toMatchObject({ name: 'Upper', locked: false });
      expect(exerciseNames(put.body.template)).toEqual(['Row', 'Bench press']);
    });

    it('retires dropped exercises and revives them in place', async () => {
      const { body } = await app.call('POST', '/api/templates', {
        name: 'Push',
        exercises: ['Bench press', 'Dip'],
      });
      const url = `/api/templates/${body.template.id}`;
      const dipId = body.template.exercises[1].id;

      const dropped = await app.call('PATCH', url, { exercises: ['Bench press'] });
      expect(exerciseNames(dropped.body.template)).toEqual(['Bench press']);
      const all = await app.call('GET', `${url}?includeRetired=true`);
      expect(all.body.template.exercises.find((item: Json) => item.id === dipId).retired).toBe(true);

      const revived = await app.call('PATCH', url, { exercises: ['dip', 'Bench press'] });
      expect(revived.body.template.exercises[0]).toMatchObject({ id: dipId, retired: false });
    });

    it('keeps workouts when their template is deleted', async () => {
      const { body } = await app.call('POST', '/api/templates', { name: 'Push' });
      const { id } = await logWorkout(app, [['Dip', 0, 10]], { template_id: body.template.id });
      await app.call('DELETE', `/api/templates/${body.template.id}`);
      expect((await app.call('GET', `/api/workouts/${id}`)).body.workout).toMatchObject({
        template_id: null,
        name: 'Push',
      });
    });
  });

  describe('workouts and sets', () => {
    it('fills in sensible defaults, with today in Melbourne', async () => {
      app.clock.advance(7 * 60 * 60_000); // 15:00 UTC, already tomorrow at home
      const { status, body } = await app.call('POST', '/api/workouts', {});
      expect(status).toBe(201);
      expect(body.workout).toMatchObject({
        name: 'Workout',
        workout_date: '2026-12-02',
        started_at: '2026-12-01T15:00:00.000Z',
        completed_at: null,
        sets: [],
      });
    });

    it('lists newest first, in pages', async () => {
      for (const workout_date of ['2026-11-02', '2026-11-03', '2026-11-01']) {
        await app.call('POST', '/api/workouts', { workout_date });
      }
      const { body } = await app.call('GET', '/api/workouts?limit=2&offset=1');
      expect(body).toMatchObject({ total: 3, limit: 2, offset: 1 });
      expect(body.workouts.map((item: Json) => item.workout_date)).toEqual([
        '2026-11-02',
        '2026-11-01',
      ]);
    });

    it('updates a workout and clears its notes with null', async () => {
      const { id } = await logWorkout(app, [], { notes: 'Tired' });
      const url = `/api/workouts/${id}`;
      const renamed = await app.call('PATCH', url, { name: 'Legs', workout_date: '2026-11-30' });
      expect(renamed.body.workout).toMatchObject({
        name: 'Legs',
        workout_date: '2026-11-30',
        notes: 'Tired',
      });
      expect((await app.call('PATCH', url, { notes: null })).body.workout.notes).toBeNull();
    });

    it('numbers sets per exercise and orders them by number', async () => {
      const { id } = await logWorkout(app, [
        ['Bench press', 80, 8],
        ['Row', 70, 8],
        ['bench press', 80, 7],
      ]);
      const { workout } = (await app.call('GET', `/api/workouts/${id}`)).body;
      const bench = workout.sets.filter((set: Json) => set.exercise_name === 'Bench press');
      expect(bench.map((set: Json) => [set.set_number, set.reps])).toEqual([
        [1, 8],
        [2, 7],
      ]);
      expect(workout.totals).toEqual({
        set_count: 3,
        exercise_count: 2,
        total_reps: 23,
        total_volume_kg: 1760,
      });
    });

    it('never gives two quick taps the same set number', async () => {
      const { id } = await logWorkout(app, []);
      const set = { exercise_name: 'Dip', weight_kg: 0, reps: 10 };
      const replies = await Promise.all(
        [1, 2, 3, 4].map(() => app.call('POST', `/api/workouts/${id}/sets`, set)),
      );
      expect(replies.map((reply) => reply.body.set.set_number).sort()).toEqual([1, 2, 3, 4]);
    });

    it('edits a set', async () => {
      const { setIds } = await logWorkout(app, [['Row', 70, 8]]);
      const { body } = await app.call('PATCH', `/api/sets/${setIds[0]}`, {
        weight_kg: 72.5,
        rpe: 8.5,
        notes: 'Strict',
      });
      expect(body.set).toMatchObject({ weight_kg: 72.5, reps: 8, rpe: 8.5, notes: 'Strict' });
      const cleared = await app.call('PATCH', `/api/sets/${setIds[0]}`, { rpe: null });
      expect(cleared.body.set).toMatchObject({ rpe: null, notes: 'Strict' });
    });

    it('deletes a set and undoes it exactly', async () => {
      const { id, setIds } = await logWorkout(app, [['Row', 70, 8], ['Row', 75, 6]]);
      const read = async () => (await app.call('GET', `/api/workouts/${id}`)).body.workout;
      const before = await read();

      const deleted = await app.call('DELETE', `/api/sets/${setIds[0]}`);
      expect(deleted.body.set.deleted_at).toBe(app.clock.now().toISOString());
      expect((await read()).sets.map((set: Json) => set.id)).toEqual([setIds[1]]);
      expect((await read()).totals).toMatchObject({ set_count: 1, total_volume_kg: 450 });
      expect((await app.call('PATCH', `/api/sets/${setIds[0]}`, { reps: 1 })).status).toBe(404);

      // Deleting again must not move the deletion time.
      app.clock.advance(5_000);
      const again = await app.call('DELETE', `/api/sets/${setIds[0]}`);
      expect(again.body.set.deleted_at).toBe(deleted.body.set.deleted_at);

      const restored = await app.call('POST', `/api/sets/${setIds[0]}/restore`);
      expect(restored.body.set.deleted_at).toBeNull();
      const after = await read();
      expect(after.totals).toEqual(before.totals);
      expect(after.sets.map((set: Json) => set.id)).toEqual(setIds);
    });

    it('deletes a workout and undoes it without reviving its deleted sets', async () => {
      const { id, setIds } = await logWorkout(app, [['Row', 70, 8], ['Row', 75, 6]]);
      await app.call('DELETE', `/api/sets/${setIds[1]}`);
      expect((await app.call('DELETE', `/api/workouts/${id}`)).status).toBe(200);

      expect((await app.call('GET', '/api/workouts')).body).toMatchObject({
        workouts: [],
        total: 0,
      });
      expect((await app.call('GET', '/api/workouts?includeDeleted=true')).body.total).toBe(1);
      expect((await app.call('GET', `/api/workouts/${id}`)).status).toBe(404);
      expect((await app.call('POST', `/api/workouts/${id}/complete`)).status).toBe(404);
      expect((await app.call('GET', '/api/exercises/Row/history')).body.sessions).toEqual([]);

      const restored = await app.call('POST', `/api/workouts/${id}/restore`);
      expect(restored.body.workout.sets.map((set: Json) => set.id)).toEqual([setIds[0]]);
      expect((await app.call('GET', '/api/workouts')).body.total).toBe(1);
    });
  });

  it('stores awkward text and numbers faithfully', async () => {
    const name = `Kelvin's "farmer's walk" — 50% 重い'); --`;
    const { id } = await logWorkout(app, [[name, 22.68, 12]]);
    const [set] = (await app.call('GET', `/api/workouts/${id}`)).body.workout.sets;
    expect(set).toMatchObject({ exercise_name: name, weight_kg: 22.68 });
    const history = await app.call('GET', `/api/exercises/${encodeURIComponent(name)}/history`);
    expect(history.body.sessions).toHaveLength(1);
  });

  it.each([
    ['POST', '/api/templates', {}, 'name is required'],
    ['POST', '/api/templates', { name: 'A', exercises: ['Dip', 'dip'] }, 'listed twice'],
    ['POST', '/api/workouts', { workout_date: '2026-02-30' }, 'workout_date'],
    ['POST', '/api/workouts', { started_at: 'yesterday' }, 'started_at'],
    ['POST', '/api/workouts', { template_id: 'nope' }, 'template_id'],
    ['POST', '/api/workouts', [], 'JSON object'],
    ['GET', '/api/workouts?limit=0', undefined, 'limit'],
    ['GET', '/api/outbox?status=lost', undefined, 'status'],
    ['GET', '/api/exercises/%E0%A4%A/history', undefined, 'address'],
  ])('answers 400 to %s %s %j', async (method, url, body, message) => {
    const reply = await app.call(method, url, body);
    expect(reply.status).toBe(400);
    expect(reply.body.error).toContain(message);
  });

  it.each([
    [{ weight_kg: 80, reps: 8 }, 'exercise_name'],
    [{ exercise_name: 'Row', reps: 8 }, 'weight_kg'],
    [{ exercise_name: 'Row', weight_kg: -1, reps: 8 }, 'weight_kg'],
    [{ exercise_name: 'Row', weight_kg: '80', reps: 8 }, 'weight_kg'],
    [{ exercise_name: 'Row', weight_kg: 80, reps: 8.5 }, 'reps'],
    [{ exercise_name: 'Row', weight_kg: 80, reps: 8, rpe: 11 }, 'rpe'],
    [{ exercise_name: 'Row\u0000', weight_kg: 80, reps: 8 }, 'exercise_name'],
  ])('rejects the set %j', async (set, field) => {
    const { id } = await logWorkout(app, []);
    const reply = await app.call('POST', `/api/workouts/${id}/sets`, set);
    expect(reply.status).toBe(400);
    expect(reply.body.error).toContain(field);
  });

  it('says so when a PATCH contains nothing it knows', async () => {
    const { setIds } = await logWorkout(app, [['Row', 70, 8]]);
    const reply = await app.call('PATCH', `/api/sets/${setIds[0]}`, { weight: 75 });
    expect(reply.status).toBe(400);
    expect(reply.body.error).toContain('weight_kg');
  });
});

describe('HTTP edge cases', () => {
  let app: TestApp | undefined;
  let folder: string | undefined;
  afterEach(async () => {
    await app?.close();
    if (folder) await rm(folder, { recursive: true });
    app = folder = undefined;
    vi.restoreAllMocks();
  });

  /** fetch tidies "../" away before sending, so path tricks need a raw request. */
  function rawStatus(url: string, rawPath: string): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
      request(url, { path: rawPath }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on('error', reject)
        .end();
    });
  }

  it('distinguishes unknown addresses, wrong methods and broken JSON', async () => {
    app = await startTestApp();
    expect((await app.call('GET', '/api/nope')).status).toBe(404);
    expect((await app.call('DELETE', '/api/targets')).status).toBe(405);
    const broken = await fetch(`${app.url}/api/workouts`, { method: 'POST', body: '{oops' });
    expect(broken.status).toBe(400);
  });

  it('refuses oversized bodies', async () => {
    app = await startTestApp();
    const reply = await app.call('POST', '/api/workouts', { notes: 'x'.repeat(1_100_000) });
    expect(reply.status).toBe(413);
  });

  it('hides the details of unexpected errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const repo = new MemoryGymRepository();
    repo.transaction = () => Promise.reject(new Error('password=hunter2'));
    app = await startTestApp('memory', { repo });
    const reply = await app.call('GET', '/api/workouts');
    expect(reply.status).toBe(500);
    expect(JSON.stringify(reply.body)).not.toContain('hunter2');
    expect(log).toHaveBeenCalledOnce();
  });

  it('serves the built app and nothing outside it', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'gym-static-'));
    const staticDir = path.join(folder, 'dist');
    await mkdir(path.join(staticDir, 'assets'), { recursive: true });
    await writeFile(path.join(folder, 'secret.txt'), 'secret');
    await writeFile(path.join(staticDir, 'index.html'), '<title>Gym Log</title>');
    await writeFile(path.join(staticDir, 'assets/app-123.js'), 'export {};');
    app = await startTestApp('memory', { staticDir });
    const get = (url: string) => fetch(app!.url + url, { redirect: 'manual' });

    const root = await get('/');
    expect([root.status, root.headers.get('location')]).toEqual([302, APP_BASE]);

    const page = await get(APP_BASE);
    expect(await page.text()).toContain('Gym Log');
    expect(page.headers.get('cache-control')).toBe('no-cache');
    expect(await (await get(`${APP_BASE}history`)).text()).toContain('Gym Log');

    const asset = await get(`${APP_BASE}assets/app-123.js`);
    expect(asset.headers.get('content-type')).toContain('text/javascript');
    expect(asset.headers.get('cache-control')).toContain('immutable');

    expect((await get(`${APP_BASE}missing.js`)).status).toBe(404);
    expect((await get('/elsewhere')).status).toBe(404);
    for (const trick of ['../secret.txt', '..%2Fsecret.txt', '%2e%2e%2fsecret.txt']) {
      expect(await rawStatus(app.url, APP_BASE + trick), trick).toBe(404);
    }
  });
});

describe('readConfig', () => {
  it('uses defaults and treats blank values as unset', () => {
    expect(readConfig({ DATABASE_URL: '', LIFTWRIGHT_WEBHOOK_URL: '' })).toMatchObject({
      port: 3000,
      databaseUrl: undefined,
      liftwrightWebhookUrl: undefined,
    });
  });

  it('rejects a bad webhook address without repeating it', () => {
    const read = () => readConfig({ LIFTWRIGHT_WEBHOOK_URL: 'liftwright?token=private' });
    expect(read).toThrow('LIFTWRIGHT_WEBHOOK_URL is not a valid');
    expect(read).not.toThrow('private');
  });
});
