import { randomUUID } from 'node:crypto';
import type { ExerciseRow, GymTx, LoggedSetRow, TargetRow } from './db/repository.js';
import { cleanName, nameKey } from './names.js';
import { bestRecords, type ExerciseRecords } from './records.js';

/** The exercise with this name in any casing, created on first use. */
export function ensureExercise(tx: GymTx, name: string, now: string): Promise<ExerciseRow> {
  return tx.ensureExercise({
    id: randomUUID(),
    name: cleanName(name),
    name_key: nameKey(name),
    default_notes: null,
    created_at: now,
    updated_at: now,
  });
}

export async function lifetimeRecords(tx: GymTx): Promise<ExerciseRecords[]> {
  const records = [...bestRecords(await tx.listLoggedSets()).values()];
  return records.sort((a, b) => (a.exercise_key < b.exercise_key ? -1 : 1));
}

export type ExerciseSession = {
  workout_id: string;
  workout_name: string;
  workout_date: string;
  completed_at: string | null;
  sets: LoggedSetRow[];
};

export type ExerciseHistory = {
  exercise_name: string;
  /** Newest session first; sets inside each session in the order performed. */
  sessions: ExerciseSession[];
  recent_sets: LoggedSetRow[];
  records: ExerciseRecords | null;
  target: TargetRow | null;
};

export async function exerciseHistory(
  tx: GymTx,
  name: string,
  sessionLimit: number,
): Promise<ExerciseHistory> {
  const key = nameKey(name);
  const sets = await tx.listLoggedSets([key]);
  const target = await tx.getTarget(key);

  const byWorkout = new Map<string, ExerciseSession>();
  for (const set of sets) {
    let session = byWorkout.get(set.workout_id);
    if (!session) {
      session = {
        workout_id: set.workout_id,
        workout_name: set.workout_name,
        workout_date: set.workout_date,
        completed_at: set.workout_completed_at,
        sets: [],
      };
      byWorkout.set(set.workout_id, session);
    }
    session.sets.push(set);
  }
  const sessions = [...byWorkout.values()].reverse().slice(0, sessionLimit);

  return {
    exercise_name: sets.at(-1)?.exercise_name ?? target?.exercise_name ?? cleanName(name),
    sessions,
    recent_sets: sessions.flatMap((session) => session.sets),
    records: bestRecords(sets).get(key) ?? null,
    target,
  };
}
