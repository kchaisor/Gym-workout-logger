import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHistory } from '../importer.js';
import { readFixture, startTestApp, STORAGES, type Json, type TestApp } from './helpers.js';

const demoState = (): Json => readFixture('hybrid-demo-state.json');
const backup = (): Json => readFixture('backup-v1.json');

describe('parseHistory', () => {
  it('refuses a file with more sessions than the import cap', () => {
    const file = backup();
    file.sessions = Array.from({ length: 20_001 }, (_, index) => ({
      ...file.sessions[0],
      id: `sess-${index}`,
    }));
    expect(() => parseHistory(file)).toThrow('sessions has more than 20000 rows');
  });

  it('reads a v1 backup file', () => {
    const plan = parseHistory(backup());

    expect(plan.warnings).toEqual([]);
    expect(plan.templates).toEqual([
      { id: 'cat-legs', name: 'Leg day', sort_order: 0, locked: true },
      { id: 'cat-push', name: 'Push', sort_order: 1, locked: true },
    ]);
    expect(plan.templateExercises.find((item) => item.id === 'ex-lunge')).toMatchObject({
      template_id: 'cat-legs',
      exercise_name: 'Walking lunge',
      retired: true,
    });
    expect(plan.templateExercises.filter((item) => item.retired)).toHaveLength(1);
  });

  it('numbers sets per exercise and closes the gaps v1 deletes leave', () => {
    const { sets } = parseHistory(backup());
    const numbers = Object.fromEntries(sets.map((set) => [set.id, set.set_number]));
    expect(numbers).toEqual({ s1: 1, s2: 2, s3: 1, s4: 1, s5: 1, s6: 1 });
  });

  it('closes old workouts and leaves only the latest one open', () => {
    const { workouts } = parseHistory(backup());
    const completed = Object.fromEntries(workouts.map((item) => [item.id, item.completed_at]));
    expect(completed).toEqual({
      'sess-ended': '2026-11-05T08:00:00.000Z',
      // Never ended in v1, so it finished with its last set.
      'sess-never-closed': '2026-11-11T21:05:00.000Z',
      'sess-under-way': null,
    });
  });

  it('links a workout to its template only when it used exactly one', () => {
    const { workouts } = parseHistory(backup());
    const links = Object.fromEntries(
      workouts.map((item) => [item.id, [item.template_id, item.name]]),
    );
    expect(links).toEqual({
      'sess-ended': ['cat-legs', 'Leg day'],
      'sess-never-closed': [null, 'Leg day + Push'],
      'sess-under-way': ['cat-push', 'Push'],
    });
  });

  it('works out a missing date in Melbourne time, not UTC', () => {
    const { workouts } = parseHistory(backup());
    // 20:30 UTC on the 11th is the morning of the 12th at home.
    expect(workouts.find((item) => item.id === 'sess-never-closed')?.workout_date).toBe(
      '2026-11-12',
    );
  });

  it('keeps every exercise note', () => {
    const plan = parseHistory(backup());
    const notes = plan.sets.filter((set) => set.notes).map((set) => [set.id, set.notes]);
    expect(notes).toEqual([['s1', 'Belt on from 100']]);
    expect(plan.workouts.find((item) => item.id === 'sess-ended')?.notes).toBe(
      'Leg press: Machine was taken',
    );
  });

  it('hashes the backup file and the raw app state of the same history equally', () => {
    const state = demoState();
    // How v1 wrote the file: everything except the unsaved screen state.
    const { logDraft, ...kept } = demoState();
    expect(logDraft).toBeDefined();
    const file = { version: 1, exportedAt: '2026-11-20T09:00:00.000Z', ...kept };
    const restored = { ...kept, prefs: {} };

    const { sourceHash } = parseHistory(state);
    expect(sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(parseHistory(file).sourceHash).toBe(sourceHash);
    expect(parseHistory(restored).sourceHash).toBe(sourceHash);
  });

  it('ignores row order and export time in the hash, but not workout data', () => {
    const { sourceHash } = parseHistory(backup());

    const shuffled = backup();
    shuffled.setEntries.reverse();
    shuffled.sessions.reverse();
    shuffled.exportedAt = '2026-12-01T00:00:00.000Z';
    shuffled.prefs.restSeconds = 120;
    expect(parseHistory(shuffled).sourceHash).toBe(sourceHash);

    const edited = backup();
    edited.setEntries[0].reps += 1;
    expect(parseHistory(edited).sourceHash).not.toBe(sourceHash);
  });

  it('reports what it cannot carry over instead of dropping it silently', () => {
    const broken = backup();
    broken.setEntries[0].sessionId = 'gone';
    broken.setEntries[1].programExerciseId = 'gone';
    broken.setEntries[2].reps = 7.5;
    broken.programExercises[4].categoryId = 'gone';
    broken.exerciseNotes[0].sessionId = 'gone';

    const plan = parseHistory(broken);
    expect(plan.sets.map((set) => set.id)).toEqual(['s4', 's5', 's6']);
    expect(plan.warnings).toEqual([
      'Skipped set s1: its workout is not in the file',
      'Skipped set s2: its exercise is not in the file',
      'Skipped set s3: 20 kg × 7.5 is not a real set',
      'Skipped note "Belt on from 100": its workout is not in the file',
      'Left Dip out of the templates: its day is not in the file',
    ]);
  });

  it.each([
    ['not an object', () => [], 'expected a JSON object'],
    ['a newer version', () => ({ ...backup(), version: 2 }), 'Unsupported backup version'],
    ['no sessions', () => ({ ...backup(), sessions: undefined }), 'sessions is missing'],
    ['a bad row', () => ({ ...backup(), sessions: [{ id: 'x' }] }), 'sessions[0]'],
  ])('rejects %s', (_, make, message) => {
    expect(() => parseHistory(make())).toThrow(message);
  });
});

describe.each(STORAGES)('POST /api/import (%s)', (storage) => {
  let app: TestApp;
  beforeEach(async () => {
    app = await startTestApp(storage);
  });
  afterEach(() => app.close());

  it('imports the demo app state once', async () => {
    const first = await app.call('POST', '/api/import', demoState());
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      alreadyImported: false,
      importedWorkouts: 2,
      importedSets: 9,
      importRun: { imported_workouts: 2, imported_sets: 9 },
      warnings: [],
    });

    const again = await app.call('POST', '/api/import', demoState());
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      alreadyImported: true,
      importedWorkouts: 0,
      importedSets: 0,
      importRun: first.body.importRun,
    });

    const { body } = await app.call('GET', '/api/workouts');
    expect(body.total).toBe(2);
    expect(body.workouts.map((item: Json) => [item.id, item.totals.set_count])).toEqual([
      ['sess-open', 2],
      ['sess-last', 7],
    ]);
  });

  it('imports a v1 backup file so history, PRs and templates all work', async () => {
    await app.call('POST', '/api/import', backup());
    await app.call('POST', '/api/import', backup());

    const { body: templates } = await app.call('GET', '/api/templates');
    expect(
      templates.templates.map((item: Json) => [
        item.name,
        item.exercises.map((exercise: Json) => exercise.exercise_name),
      ]),
    ).toEqual([
      ['Leg day', ['Back squat', 'Leg press']],
      ['Push', ['Overhead press', 'Dip']],
    ]);

    const { body: withRetired } = await app.call('GET', '/api/templates?includeRetired=true');
    expect(withRetired.templates[0].exercises).toHaveLength(3);

    const { body: history } = await app.call('GET', '/api/exercises/back%20squat/history');
    expect(history.sessions.map((item: Json) => item.sets.length)).toEqual([1, 2]);
    expect(history.records.best_weight).toMatchObject({ value: 105, reps: 3, set_id: 's4' });
  });

  it('sends Liftwright nothing for imported history', async () => {
    await app.call('POST', '/api/import', backup());
    const { body: done } = await app.call('POST', '/api/workouts/sess-ended/complete');
    expect(done).toMatchObject({ alreadyCompleted: true, summary: null, event: null });
    expect((await app.call('GET', '/api/outbox')).body.events).toEqual([]);
  });

  it('adds only new rows from a later export and keeps v2 edits', async () => {
    await app.call('POST', '/api/import', backup());
    await app.call('PATCH', '/api/sets/s1', { reps: 6 });
    await app.call('DELETE', '/api/sets/s2');

    const later = backup();
    later.setEntries.push({
      ...later.setEntries[5],
      id: 's7',
      sortOrder: 1,
      createdAt: '2026-11-20T08:50:00.000Z',
    });
    const { body } = await app.call('POST', '/api/import', later);
    expect(body).toMatchObject({ alreadyImported: false, importedWorkouts: 0, importedSets: 1 });

    const { body: ended } = await app.call('GET', '/api/workouts/sess-ended');
    expect(ended.workout.sets.map((set: Json) => [set.id, set.reps])).toEqual([
      ['s1', 6],
      ['s3', 12],
    ]);
  });

  it('imports once when the same file is sent twice at the same moment', async () => {
    const replies = await Promise.all([
      app.call('POST', '/api/import', backup()),
      app.call('POST', '/api/import', backup()),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 201]);
    expect((await app.call('GET', '/api/workouts')).body.total).toBe(3);
  });

  it('writes nothing when the file is bad', async () => {
    const reply = await app.call('POST', '/api/import', { ...backup(), setEntries: [{}] });
    expect(reply.status).toBe(400);
    expect(reply.body.error).toContain('setEntries[0]');
    expect((await app.call('GET', '/api/workouts')).body.total).toBe(0);
    expect((await app.call('GET', '/api/templates')).body.templates).toEqual([]);
  });
});
