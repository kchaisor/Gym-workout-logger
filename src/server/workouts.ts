import { randomUUID } from 'node:crypto';
import { toDateKey } from './dates.js';
import type { GymTx, OutboxRow, SetRow, WorkoutPatch, WorkoutRow } from './db/repository.js';
import { badRequest, notFound } from './errors.js';
import { ensureExercise } from './exercises.js';
import {
  estimatedOneRepMax,
  newRecords,
  round2,
  setVolume,
  type PersonalRecord,
} from './records.js';
import { Fields, LIMITS, requireChange } from './validate.js';

export const WORKOUT_COMPLETED = 'workout.completed';

export type WorkoutTotals = {
  set_count: number;
  exercise_count: number;
  total_reps: number;
  total_volume_kg: number;
};

export type WorkoutListItem = WorkoutRow & { totals: WorkoutTotals };
export type WorkoutView = WorkoutListItem & { sets: SetRow[] };

export type ExerciseSummary = {
  exercise_name: string;
  set_count: number;
  total_reps: number;
  total_volume_kg: number;
  top_set: { weight_kg: number; reps: number };
  best_estimated_1rm: number;
};

export type SessionSummary = {
  totals: WorkoutTotals;
  exercises: ExerciseSummary[];
  personal_records: PersonalRecord[];
};

function totalsOf(sets: SetRow[]): WorkoutTotals {
  return {
    set_count: sets.length,
    exercise_count: new Set(sets.map((set) => set.exercise_key)).size,
    total_reps: sets.reduce((sum, set) => sum + set.reps, 0),
    total_volume_kg: round2(sets.reduce((sum, set) => sum + setVolume(set), 0)),
  };
}

function summariseExercises(sets: SetRow[]): ExerciseSummary[] {
  const groups = new Map<string, SetRow[]>();
  for (const set of sets) {
    groups.set(set.exercise_key, [...(groups.get(set.exercise_key) ?? []), set]);
  }
  return [...groups.values()].map((group) => {
    const { set_count, total_reps, total_volume_kg } = totalsOf(group);
    const top = group.reduce((best, set) =>
      set.weight_kg > best.weight_kg || (set.weight_kg === best.weight_kg && set.reps > best.reps)
        ? set
        : best,
    );
    return {
      exercise_name: group[0].exercise_name,
      set_count,
      total_reps,
      total_volume_kg,
      top_set: { weight_kg: top.weight_kg, reps: top.reps },
      best_estimated_1rm: Math.max(
        ...group.map((set) => estimatedOneRepMax(set.weight_kg, set.reps)),
      ),
    };
  });
}

async function toView(tx: GymTx, workout: WorkoutRow): Promise<WorkoutView> {
  const sets = await tx.listSets([workout.id]);
  return { ...workout, totals: totalsOf(sets), sets };
}

/** Locks the workout for this transaction; a soft-deleted one counts as missing. */
async function lockLiveWorkout(tx: GymTx, id: string): Promise<WorkoutRow> {
  const workout = await tx.lockWorkout(id);
  if (!workout || workout.deleted_at) throw notFound('Workout');
  return workout;
}

export async function listWorkouts(
  tx: GymTx,
  options: { limit: number; offset: number; includeDeleted: boolean },
): Promise<{ workouts: WorkoutListItem[]; total: number }> {
  const { rows, total } = await tx.listWorkouts(options);
  const sets = await tx.listSets(rows.map((row) => row.id));
  return {
    workouts: rows.map((row) => ({
      ...row,
      totals: totalsOf(sets.filter((set) => set.workout_id === row.id)),
    })),
    total,
  };
}

export async function getWorkout(tx: GymTx, id: string): Promise<WorkoutView> {
  const workout = await tx.getWorkout(id);
  if (!workout || workout.deleted_at) throw notFound('Workout');
  return toView(tx, workout);
}

type WorkoutInput = Pick<
  WorkoutPatch,
  'template_id' | 'name' | 'workout_date' | 'started_at' | 'notes'
>;

export function readWorkoutInput(body: unknown): WorkoutInput {
  const fields = Fields.from(body);
  return {
    template_id: fields.nullableText('template_id'),
    name: fields.text('name'),
    workout_date: fields.dateKey('workout_date'),
    started_at: fields.instant('started_at'),
    notes: fields.nullableText('notes'),
  };
}

async function templateName(tx: GymTx, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const template = await tx.getTemplate(id);
  if (!template) throw badRequest('template_id does not match a template');
  return template.name;
}

export async function createWorkout(
  tx: GymTx,
  input: WorkoutInput,
  now: string,
): Promise<WorkoutView> {
  const existing = await tx.listWorkouts({ limit: 1, offset: 0, includeDeleted: true });
  if (existing.total >= 50_000) throw badRequest('This log already holds 50,000 workouts');
  const fromTemplate = await templateName(tx, input.template_id);
  const started_at = input.started_at ?? now;
  const workout: WorkoutRow = {
    id: randomUUID(),
    template_id: input.template_id ?? null,
    name: input.name ?? fromTemplate ?? 'Workout',
    workout_date: input.workout_date ?? toDateKey(new Date(started_at)),
    started_at,
    completed_at: null,
    notes: input.notes ?? null,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  await tx.insertWorkout(workout);
  return toView(tx, workout);
}

export async function patchWorkout(
  tx: GymTx,
  id: string,
  input: WorkoutInput,
  now: string,
): Promise<WorkoutView> {
  requireChange(input, ['template_id', 'name', 'workout_date', 'started_at', 'notes']);
  await lockLiveWorkout(tx, id);
  await templateName(tx, input.template_id);
  return toView(tx, (await tx.updateWorkout(id, { ...input, updated_at: now }))!);
}

/** Soft delete (or undo). Its sets keep their own deleted_at, so undo is exact. */
export async function setWorkoutDeleted(
  tx: GymTx,
  id: string,
  deleted: boolean,
  now: string,
): Promise<WorkoutView> {
  const workout = await tx.lockWorkout(id);
  if (!workout) throw notFound('Workout');
  // Repeating a delete keeps the original deletion time.
  if (Boolean(workout.deleted_at) === deleted) return toView(tx, workout);
  const patch = { deleted_at: deleted ? now : null, updated_at: now };
  return toView(tx, (await tx.updateWorkout(id, patch))!);
}

export type NewSetInput = {
  exercise_name: string;
  weight_kg: number;
  reps: number;
  set_number: number | undefined;
  rpe: number | null;
  notes: string | null;
};

export function readNewSet(body: unknown): NewSetInput {
  const fields = Fields.from(body);
  return {
    exercise_name: fields.requiredText('exercise_name'),
    weight_kg: fields.requiredNumber('weight_kg', LIMITS.weight),
    reps: fields.requiredNumber('reps', LIMITS.reps),
    set_number: fields.number('set_number', LIMITS.setNumber),
    rpe: fields.nullableNumber('rpe', LIMITS.rpe) ?? null,
    notes: fields.nullableText('notes') ?? null,
  };
}

export async function addSet(
  tx: GymTx,
  workoutId: string,
  input: NewSetInput,
  now: string,
): Promise<SetRow> {
  // The lock also keeps two quick taps from both becoming "set 3".
  await lockLiveWorkout(tx, workoutId);
  const logged = await tx.listSets([workoutId]);
  if (logged.length >= 300) throw badRequest('A workout can hold at most 300 sets');
  const exercise = await ensureExercise(tx, input.exercise_name, now);
  const siblings = logged.filter((set) => set.exercise_key === exercise.name_key);
  const set: SetRow = {
    id: randomUUID(),
    workout_id: workoutId,
    exercise_name: exercise.name,
    exercise_key: exercise.name_key,
    exercise_id: exercise.id,
    set_number: input.set_number ?? (siblings.at(-1)?.set_number ?? 0) + 1,
    weight_kg: input.weight_kg,
    reps: input.reps,
    rpe: input.rpe,
    notes: input.notes,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  await tx.insertSet(set);
  return set;
}

type SetInput = Pick<
  Partial<SetRow>,
  'weight_kg' | 'reps' | 'set_number' | 'rpe' | 'notes'
>;

export function readSetPatch(body: unknown): SetInput {
  const fields = Fields.from(body);
  return {
    weight_kg: fields.number('weight_kg', LIMITS.weight),
    reps: fields.number('reps', LIMITS.reps),
    set_number: fields.number('set_number', LIMITS.setNumber),
    rpe: fields.nullableNumber('rpe', LIMITS.rpe),
    notes: fields.nullableText('notes'),
  };
}

export async function patchSet(
  tx: GymTx,
  id: string,
  input: SetInput,
  now: string,
): Promise<SetRow> {
  requireChange(input, ['weight_kg', 'reps', 'set_number', 'rpe', 'notes']);
  const set = await tx.getSet(id);
  if (!set || set.deleted_at) throw notFound('Set');
  return (await tx.updateSet(id, { ...input, updated_at: now }))!;
}

export async function setSetDeleted(
  tx: GymTx,
  id: string,
  deleted: boolean,
  now: string,
): Promise<SetRow> {
  const set = await tx.getSet(id);
  if (!set) throw notFound('Set');
  if (Boolean(set.deleted_at) === deleted) return set;
  return (await tx.updateSet(id, { deleted_at: deleted ? now : null, updated_at: now }))!;
}

export function completionKey(workoutId: string): string {
  return `${WORKOUT_COMPLETED}:${workoutId}`;
}

export type CompletionResult = {
  alreadyCompleted: boolean;
  workout: WorkoutView;
  /** As it was at first completion; null for imported history, which has no event. */
  summary: SessionSummary | null;
  event: Omit<OutboxRow, 'payload_json'> | null;
};

function toCompletion(
  alreadyCompleted: boolean,
  workout: WorkoutView,
  row: OutboxRow | null,
): CompletionResult {
  if (!row) return { alreadyCompleted, workout, summary: null, event: null };
  const { payload_json, ...event } = row;
  return { alreadyCompleted, workout, summary: payload_json.summary as SessionSummary, event };
}

/**
 * Marks the workout complete and queues its Liftwright event in the same
 * transaction, so neither can exist without the other. Safe to repeat: only
 * the call that actually completes the workout queues anything.
 */
export async function completeWorkout(
  tx: GymTx,
  id: string,
  now: string,
): Promise<CompletionResult> {
  const workout = await lockLiveWorkout(tx, id);
  const key = completionKey(id);
  if (workout.completed_at) {
    return toCompletion(true, await toView(tx, workout), await tx.getOutboxByKey(key));
  }

  const completed = await toView(
    tx,
    (await tx.updateWorkout(id, { completed_at: now, updated_at: now }))!,
  );
  const exerciseKeys = [...new Set(completed.sets.map((set) => set.exercise_key))];
  const summary: SessionSummary = {
    totals: completed.totals,
    exercises: summariseExercises(completed.sets),
    personal_records: newRecords(id, await tx.listLoggedSets(exerciseKeys)),
  };
  const row: OutboxRow = {
    id: randomUUID(),
    event_type: WORKOUT_COMPLETED,
    idempotency_key: key,
    payload_json: {
      version: 1,
      event: WORKOUT_COMPLETED,
      recipient: '@Liftwright',
      idempotency_key: key,
      occurred_at: now,
      workout: {
        id: completed.id,
        name: completed.name,
        template_id: completed.template_id,
        workout_date: completed.workout_date,
        started_at: completed.started_at,
        completed_at: completed.completed_at,
        notes: completed.notes,
      },
      sets: completed.sets.map((set) => ({
        id: set.id,
        exercise_name: set.exercise_name,
        set_number: set.set_number,
        weight_kg: set.weight_kg,
        reps: set.reps,
        rpe: set.rpe,
        notes: set.notes,
      })),
      summary,
    },
    status: 'pending',
    attempts: 0,
    next_attempt_at: now,
    last_error: null,
    delivered_at: null,
    created_at: now,
  };
  if (!(await tx.insertOutbox(row))) {
    throw new Error(`Outbox already has ${key} for a workout that was not complete`);
  }
  return toCompletion(false, completed, row);
}
