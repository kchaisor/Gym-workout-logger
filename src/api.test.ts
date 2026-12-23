import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createApi, type Api } from './api';
import { readFixture, startTestApp, type TestApp } from './server/__tests__/helpers';

const SET = { weight_kg: 80, reps: 8, rpe: 8, notes: null };

describe('api client against the real server', () => {
  let app: TestApp;
  let api: Api;

  beforeEach(async () => {
    app = await startTestApp();
    api = createApi(app.url);
  });
  afterEach(() => app.close());

  it('runs a workout from template to summary, and finishing twice is harmless', async () => {
    const template = await api.createTemplate({
      name: 'Push',
      locked: false,
      exercises: ['Bench press', 'Dip'],
    });
    const workout = await api.startWorkout(template.id);
    expect(workout).toMatchObject({ name: 'Push', template_id: template.id, completed_at: null });

    const set = await api.addSet(workout.id, { exercise_name: 'Bench press', ...SET });
    expect(await api.updateSet(set.id, { ...SET, reps: 9 })).toMatchObject({ reps: 9, rpe: 8 });

    const first = await api.completeWorkout(workout.id);
    expect(first).toMatchObject({
      alreadyCompleted: false,
      summary: { totals: { set_count: 1, total_reps: 9, total_volume_kg: 720 } },
      event: { status: 'pending' },
    });
    const second = await api.completeWorkout(workout.id);
    expect(second).toMatchObject({ alreadyCompleted: true, summary: first.summary });
    expect(await api.outbox()).toHaveLength(1);
    expect(await api.dispatchOutbox()).toMatchObject({ skipped: true });
  });

  it('starts a blank workout and moves it to another day', async () => {
    const { id } = await api.startWorkout(null);
    expect(await api.setWorkoutDate(id, '2026-11-30')).toMatchObject({
      name: 'Workout',
      workout_date: '2026-11-30',
    });
  });

  it('deletes and restores sets and workouts', async () => {
    const { id } = await api.startWorkout(null);
    const set = await api.addSet(id, { exercise_name: 'Squat', ...SET });

    await api.deleteSet(set.id);
    expect((await api.workout(id)).sets).toEqual([]);
    await api.restoreSet(set.id);
    expect((await api.workout(id)).sets).toEqual([expect.objectContaining({ id: set.id })]);

    await api.deleteWorkout(id);
    expect(await api.workouts(20)).toEqual({ workouts: [], total: 0 });
    await api.restoreWorkout(id);
    expect((await api.workouts(20)).workouts).toEqual([expect.objectContaining({ id })]);
  });

  it('pages through more workouts than the server returns at once', async () => {
    for (let i = 0; i < 205; i += 1) await api.startWorkout(null);
    const { workouts, total } = await api.workouts(1_000);
    expect(total).toBe(205);
    expect(new Set(workouts.map((workout) => workout.id)).size).toBe(205);
    expect((await api.workouts(3)).workouts).toHaveLength(3);
  });

  it('keeps names with slashes, percent signs and question marks intact', async () => {
    const name = 'Cable/rope 50% row?';
    const { id } = await api.startWorkout(null);
    await api.addSet(id, { exercise_name: name, ...SET });
    const history = await api.exerciseHistory(name, 3);
    expect(history).toMatchObject({ exercise_name: name, sessions: [{ workout_id: id }] });
    expect((await api.records()).map((item) => item.exercise_name)).toEqual([name]);
  });

  it('edits, locks and deletes a template, listing retired lifts only when asked', async () => {
    const { id } = await api.createTemplate({
      name: 'Legs',
      locked: false,
      exercises: ['Squat', 'Lunge'],
    });
    const names = async (includeRetired: boolean) =>
      (await api.templates(includeRetired))[0].exercises.map((item) => item.exercise_name).sort();

    await api.setTemplateLocked(id, true);
    const saved = await api.replaceTemplate(id, { name: 'Leg day', locked: true, exercises: ['Squat'] });
    expect(saved).toMatchObject({ name: 'Leg day', locked: true });
    expect(await names(false)).toEqual(['Squat']);
    expect(await names(true)).toEqual(['Lunge', 'Squat']);

    await api.deleteTemplate(id);
    await expect(api.template(id)).rejects.toMatchObject({ status: 404 });
  });

  it('saves a target that the exercise history then carries', async () => {
    const target = await api.saveTarget({
      exercise_name: 'Squat',
      target_weight: 100,
      target_reps: 5,
      target_sets: 3,
      target_rpe: null,
      notes: null,
      source: 'manual',
    });
    expect(await api.targets()).toEqual([target]);
    expect((await api.exerciseHistory('squat', 3)).target).toEqual(target);
  });

  it('imports a v1 backup once', async () => {
    const first = await api.importHistory(readFixture('backup-v1.json'));
    expect(first).toMatchObject({ alreadyImported: false, importedWorkouts: 3 });
    const again = await api.importHistory(readFixture('backup-v1.json'));
    expect(again).toMatchObject({
      alreadyImported: true,
      importedWorkouts: 0,
      importRun: { imported_workouts: 3 },
    });
  });

  it('passes on what the server said was wrong', async () => {
    const { id } = await api.startWorkout(null);
    await expect(
      api.addSet(id, { exercise_name: 'Squat', ...SET, reps: 1.5 }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('reps') });
  });
});

describe('api client when the server cannot be reached', () => {
  it('reports no answer as status 0', async () => {
    const api = createApi('', () => Promise.reject(new TypeError('Load failed')));
    const error = await api.targets().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, message: expect.stringContaining('No answer') });
  });

  it('points to signing in again when a web page comes back instead of data', async () => {
    const api = createApi('', () => Promise.resolve(new Response('<html>Sign in</html>')));
    await expect(api.targets()).rejects.toThrow('Reopen the app');
  });
});
