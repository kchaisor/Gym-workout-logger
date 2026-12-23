import type { LoggedSetRow, SetRow } from './db/repository.js';

export const RECORD_TYPES = ['weight', 'estimated_1rm', 'set_volume'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

/** The set that holds a record, and the value it scored. */
export type RecordMark = {
  value: number;
  weight_kg: number;
  reps: number;
  set_id: string;
  workout_id: string;
  achieved_on: string;
};

export type ExerciseRecords = {
  exercise_name: string;
  exercise_key: string;
  /** Heaviest weight; `reps` is the most reps done at that weight. */
  best_weight: RecordMark;
  best_estimated_1rm: RecordMark;
  best_set_volume: RecordMark;
};

export type PersonalRecord = {
  exercise_name: string;
  type: RecordType;
  value: number;
  /** Null when this is the first time the exercise has been logged. */
  previous_value: number | null;
  weight_kg: number;
  reps: number;
  set_id: string;
};

/** Two decimals, so floating-point noise can never look like a new record. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Epley estimate; a single is its own one-rep max. */
export function estimatedOneRepMax(weightKg: number, reps: number): number {
  if (reps <= 0) return 0;
  return round2(reps > 1 ? weightKg * (1 + reps / 30) : weightKg);
}

export function setVolume(set: Pick<SetRow, 'weight_kg' | 'reps'>): number {
  return round2(set.weight_kg * set.reps);
}

function mark(set: LoggedSetRow, value: number): RecordMark {
  return {
    value,
    weight_kg: set.weight_kg,
    reps: set.reps,
    set_id: set.id,
    workout_id: set.workout_id,
    achieved_on: set.workout_date,
  };
}

/**
 * Best marks per exercise, keyed by exercise_key. `sets` must be oldest first:
 * on a tie the earliest set keeps the record, except that equal weight for more
 * reps is a better weight record. Sets with no reps are failed lifts and never count.
 */
export function bestRecords(sets: LoggedSetRow[]): Map<string, ExerciseRecords> {
  const records = new Map<string, ExerciseRecords>();
  for (const set of sets) {
    if (set.reps <= 0) continue;
    const weight = mark(set, set.weight_kg);
    const oneRepMax = mark(set, estimatedOneRepMax(set.weight_kg, set.reps));
    const volume = mark(set, setVolume(set));
    const current = records.get(set.exercise_key);
    if (!current) {
      records.set(set.exercise_key, {
        exercise_name: set.exercise_name,
        exercise_key: set.exercise_key,
        best_weight: weight,
        best_estimated_1rm: oneRepMax,
        best_set_volume: volume,
      });
      continue;
    }
    const { best_weight: best } = current;
    if (weight.value > best.value || (weight.value === best.value && weight.reps > best.reps)) {
      current.best_weight = weight;
    }
    if (oneRepMax.value > current.best_estimated_1rm.value) current.best_estimated_1rm = oneRepMax;
    if (volume.value > current.best_set_volume.value) current.best_set_volume = volume;
  }
  return records;
}

/** Records the workout set by strictly beating everything logged in other workouts. */
export function newRecords(workoutId: string, sets: LoggedSetRow[]): PersonalRecord[] {
  const achieved = bestRecords(sets.filter((set) => set.workout_id === workoutId));
  const previous = bestRecords(sets.filter((set) => set.workout_id !== workoutId));
  return [...achieved.values()].flatMap((now) => {
    const before = previous.get(now.exercise_key);
    const pairs: Array<[RecordType, RecordMark, RecordMark | undefined]> = [
      ['weight', now.best_weight, before?.best_weight],
      ['estimated_1rm', now.best_estimated_1rm, before?.best_estimated_1rm],
      ['set_volume', now.best_set_volume, before?.best_set_volume],
    ];
    return pairs
      .filter(([, best, prior]) => best.value > (prior?.value ?? 0))
      .map(([type, best, prior]) => ({
        exercise_name: now.exercise_name,
        type,
        value: best.value,
        previous_value: prior?.value ?? null,
        weight_kg: best.weight_kg,
        reps: best.reps,
        set_id: best.set_id,
      }));
  });
}
