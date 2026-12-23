import { describe, expect, it } from 'vitest';
import type { SetRow, TemplateView } from './api';
import { currentExerciseKey, planExercises, uniqueNames, withSet } from './workoutPlan';

function set(id: string, exercise: string, set_number: number, minute: number): SetRow {
  return {
    id,
    workout_id: 'w1',
    exercise_name: exercise,
    exercise_key: exercise.toLowerCase(),
    exercise_id: null,
    set_number,
    weight_kg: 60,
    reps: 8,
    rpe: null,
    notes: null,
    deleted_at: null,
    created_at: `2026-12-01T08:${String(minute).padStart(2, '0')}:00.000Z`,
    updated_at: '2026-12-01T08:00:00.000Z',
  };
}

const template = {
  exercises: [
    { exercise_name: 'Bench press', default_notes: 'Belt off' },
    { exercise_name: 'Dip', default_notes: null },
  ],
} as TemplateView;

describe('planExercises', () => {
  it('lists the template, then other logged lifts, then ones just picked', () => {
    const sets = [set('b', 'Row', 1, 5), set('a', 'BENCH press', 1, 1)];
    const plan = planExercises(template, sets, ['Curl', 'row']);
    expect(plan.map((item) => [item.name, item.sets.map((s) => s.id)])).toEqual([
      ['Bench press', ['a']],
      ['Dip', []],
      ['Row', ['b']],
      ['Curl', []],
    ]);
    expect(plan[0].cue).toBe('Belt off');
  });

  it('works for a blank workout', () => {
    expect(planExercises(null, [], [])).toEqual([]);
  });
});

describe('currentExerciseKey', () => {
  it('resumes at the lift logged last, or starts at the first', () => {
    const sets = [set('a', 'Dip', 1, 9), set('b', 'Bench press', 1, 2)];
    expect(currentExerciseKey(planExercises(template, sets, []))).toBe('dip');
    expect(currentExerciseKey(planExercises(template, [], []))).toBe('bench press');
    expect(currentExerciseKey([])).toBeNull();
  });
});

describe('withSet', () => {
  it('adds a new set in order and replaces an edited one', () => {
    const [one, two] = [set('a', 'Dip', 1, 1), set('b', 'Dip', 2, 2)];
    expect(withSet([two], one)).toEqual([one, two]);
    expect(withSet([one, two], { ...one, reps: 12 })).toEqual([{ ...one, reps: 12 }, two]);
  });
});

describe('uniqueNames', () => {
  it('merges spellings of one lift and sorts', () => {
    expect(uniqueNames(['Squat', 'bench  press', 'Bench Press'])).toEqual(['bench press', 'Squat']);
  });
});
