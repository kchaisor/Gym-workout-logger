import { describe, expect, it } from 'vitest';
import type { ExerciseSession, TargetRow } from './api';
import {
  describeTarget,
  draftFromTarget,
  parseSet,
  previousSession,
  step,
  suggestSet,
} from './setDraft';
import { parseTarget, targetForm } from './targetForm';

const target: TargetRow = {
  id: 't1',
  exercise_name: 'Bench press',
  exercise_key: 'bench press',
  target_weight: 82.5,
  target_reps: 8,
  target_sets: 3,
  target_rpe: 8,
  notes: 'Pause the first rep',
  source: 'liftwright',
  updated_at: '2026-12-01T00:00:00.000Z',
};
const lift = (weight_kg: number, reps: number, rpe: number | null = null) => ({
  weight_kg,
  reps,
  rpe,
});

describe('suggestSet', () => {
  const previous = { sets: [lift(80, 8, 7.5), lift(80, 6)] };

  it('starts from the target when there is one', () => {
    expect(suggestSet([], target, previous)).toEqual(draftFromTarget(target));
    expect(draftFromTarget(target)).toEqual({ weight: '82.5', reps: '8', rpe: '8', notes: '' });
  });

  it('falls back to how last session began, then to blank', () => {
    expect(suggestSet([], null, previous)).toEqual({
      weight: '80',
      reps: '8',
      rpe: '7.5',
      notes: '',
    });
    expect(suggestSet([], null, null)).toEqual({ weight: '', reps: '', rpe: '', notes: '' });
  });

  it('repeats the set just done, even when it was off target', () => {
    expect(suggestSet([lift(82.5, 8), lift(77.5, 7)], target, previous)).toMatchObject({
      weight: '77.5',
      reps: '7',
      rpe: '',
    });
  });

  it('leaves RPE blank when the target has none', () => {
    expect(draftFromTarget({ ...target, target_rpe: null }).rpe).toBe('');
  });
});

describe('previousSession', () => {
  it('skips the workout under way', () => {
    const sessions = [{ workout_id: 'now' }, { workout_id: 'before' }] as ExerciseSession[];
    expect(previousSession(sessions, 'now')?.workout_id).toBe('before');
    expect(previousSession(sessions.slice(0, 1), 'now')).toBeNull();
  });
});

describe('parseSet', () => {
  const draft = { weight: '82.5', reps: '8', rpe: '', notes: ' ' };

  it('reads numbers, with a comma as the decimal point too', () => {
    const value = { weight_kg: 82.5, reps: 8, rpe: null, notes: null };
    expect(parseSet(draft)).toEqual({ ok: true, value });
    expect(parseSet({ ...draft, weight: '82,5' })).toEqual({ ok: true, value });
    expect(parseSet({ ...draft, weight: '0', rpe: '7.5', notes: 'Slow' })).toEqual({
      ok: true,
      value: { weight_kg: 0, reps: 8, rpe: 7.5, notes: 'Slow' },
    });
  });

  it.each([
    [{ weight: '' }, 'weight'],
    [{ weight: '8.2.5' }, 'weight'],
    [{ weight: '-5' }, 'weight'],
    [{ reps: '' }, 'reps'],
    [{ reps: '7.5' }, 'reps'],
    [{ rpe: '11' }, 'RPE'],
    [{ rpe: '0' }, 'RPE'],
  ])('rejects %o', (patch, word) => {
    expect(parseSet({ ...draft, ...patch })).toEqual({
      ok: false,
      error: expect.stringContaining(word),
    });
  });
});

describe('step', () => {
  it('moves from what is typed, never below zero', () => {
    expect(step('80', 2.5)).toBe('82.5');
    expect(step('82,5', -2.5)).toBe('80');
    expect(step('1', -2.5)).toBe('0');
    expect(step('', 1)).toBe('1');
    expect(step('0.1', 0.2)).toBe('0.3');
  });
});

describe('targets', () => {
  it('describes a target on one line', () => {
    expect(describeTarget(target)).toBe('82.5 kg · 3 × 8 · RPE 8');
    expect(describeTarget({ ...target, target_weight: 0, target_rpe: null })).toBe(
      'Bodyweight · 3 × 8',
    );
  });

  it('turns the form back into the same target, marked as set by hand', () => {
    expect(parseTarget(targetForm(target))).toEqual({
      ok: true,
      value: {
        exercise_name: 'Bench press',
        target_weight: 82.5,
        target_sets: 3,
        target_reps: 8,
        target_rpe: 8,
        notes: 'Pause the first rep',
        source: 'manual',
      },
    });
  });

  it.each([
    [{ exercise: ' ' }, 'Name'],
    [{ weight: '' }, 'weight'],
    [{ sets: '0' }, 'Sets'],
    [{ reps: '2.5' }, 'Sets'],
    [{ rpe: '12' }, 'RPE'],
  ])('rejects a form with %o', (patch, word) => {
    expect(parseTarget({ ...targetForm(target), ...patch })).toEqual({
      ok: false,
      error: expect.stringContaining(word),
    });
  });
});
