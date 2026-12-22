/**
 * Storage contract. Row types mirror the SQL columns exactly (snake_case);
 * timestamps are UTC ISO strings and calendar days are YYYY-MM-DD strings.
 */

export type ExerciseRow = {
  id: string;
  name: string;
  name_key: string;
  default_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type TemplateRow = {
  id: string;
  name: string;
  sort_order: number;
  locked: boolean;
  created_at: string;
  updated_at: string;
};

export type TemplateExerciseRow = {
  id: string;
  template_id: string;
  exercise_id: string;
  sort_order: number;
  retired: boolean;
  created_at: string;
};

export type TemplateExerciseView = TemplateExerciseRow & {
  exercise_name: string;
  default_notes: string | null;
};

export type WorkoutRow = {
  id: string;
  template_id: string | null;
  name: string;
  workout_date: string;
  started_at: string;
  completed_at: string | null;
  notes: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SetRow = {
  id: string;
  workout_id: string;
  exercise_name: string;
  exercise_key: string;
  exercise_id: string | null;
  set_number: number;
  weight_kg: number;
  reps: number;
  rpe: number | null;
  notes: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A live set together with the live workout it belongs to. */
export type LoggedSetRow = SetRow & {
  workout_name: string;
  workout_date: string;
  workout_started_at: string;
  workout_completed_at: string | null;
};

export type TargetRow = {
  id: string;
  exercise_name: string;
  exercise_key: string;
  target_weight: number;
  target_reps: number;
  target_sets: number;
  target_rpe: number | null;
  notes: string | null;
  source: string;
  updated_at: string;
};

export const OUTBOX_STATUSES = ['pending', 'delivered', 'failed'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export type OutboxRow = {
  id: string;
  event_type: string;
  idempotency_key: string;
  payload_json: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  delivered_at: string | null;
  created_at: string;
};

export type ImportRunRow = {
  id: string;
  source_hash: string;
  imported_workouts: number;
  imported_sets: number;
  created_at: string;
};

export type TemplatePatch = Partial<Pick<TemplateRow, 'name' | 'sort_order' | 'locked'>> &
  Pick<TemplateRow, 'updated_at'>;
export type WorkoutPatch = Partial<
  Pick<
    WorkoutRow,
    'template_id' | 'name' | 'workout_date' | 'started_at' | 'completed_at' | 'notes' | 'deleted_at'
  >
> &
  Pick<WorkoutRow, 'updated_at'>;
export type SetPatch = Partial<
  Pick<SetRow, 'set_number' | 'weight_kg' | 'reps' | 'rpe' | 'notes' | 'deleted_at'>
> &
  Pick<SetRow, 'updated_at'>;
export type OutboxAttempt = Pick<
  OutboxRow,
  'status' | 'attempts' | 'next_attempt_at' | 'last_error' | 'delivered_at'
>;

/**
 * Everything that can be done inside one transaction. Inserts return false,
 * writing nothing, when the row's unique key is already taken.
 */
export interface GymTx {
  /** Inserts the exercise, or returns the one already using its name_key. */
  ensureExercise(row: ExerciseRow): Promise<ExerciseRow>;
  setExerciseDefaultNotes(id: string, notes: string | null, updatedAt: string): Promise<void>;

  listTemplates(): Promise<TemplateRow[]>;
  getTemplate(id: string): Promise<TemplateRow | null>;
  insertTemplate(row: TemplateRow): Promise<boolean>;
  updateTemplate(id: string, patch: TemplatePatch): Promise<TemplateRow | null>;
  /** Hard delete: its exercises go too, and its workouts keep a null template_id. */
  deleteTemplate(id: string): Promise<boolean>;
  listTemplateExercises(templateIds: string[]): Promise<TemplateExerciseView[]>;
  insertTemplateExercise(row: TemplateExerciseRow): Promise<boolean>;
  updateTemplateExercise(
    id: string,
    patch: Pick<TemplateExerciseRow, 'sort_order' | 'retired'>,
  ): Promise<void>;

  /** Newest first. */
  listWorkouts(options: {
    limit: number;
    offset: number;
    includeDeleted: boolean;
  }): Promise<{ rows: WorkoutRow[]; total: number }>;
  /** Also returns soft-deleted rows; callers decide what a deleted workout means. */
  getWorkout(id: string): Promise<WorkoutRow | null>;
  /** getWorkout, holding the row until the transaction ends. */
  lockWorkout(id: string): Promise<WorkoutRow | null>;
  insertWorkout(row: WorkoutRow): Promise<boolean>;
  updateWorkout(id: string, patch: WorkoutPatch): Promise<WorkoutRow | null>;

  /** Non-deleted sets, ordered by set_number then created_at. */
  listSets(workoutIds: string[]): Promise<SetRow[]>;
  /** Non-deleted sets in non-deleted workouts, oldest first; all exercises when no keys given. */
  listLoggedSets(exerciseKeys?: string[]): Promise<LoggedSetRow[]>;
  /** Also returns soft-deleted rows. */
  getSet(id: string): Promise<SetRow | null>;
  insertSet(row: SetRow): Promise<boolean>;
  updateSet(id: string, patch: SetPatch): Promise<SetRow | null>;

  listTargets(): Promise<TargetRow[]>;
  getTarget(exerciseKey: string): Promise<TargetRow | null>;
  /** Replaces the target with the same exercise_key, keeping its id. */
  upsertTarget(row: TargetRow): Promise<TargetRow>;

  insertOutbox(row: OutboxRow): Promise<boolean>;
  getOutboxByKey(idempotencyKey: string): Promise<OutboxRow | null>;
  /** Newest first. */
  listOutbox(options: { status?: OutboxStatus; limit: number }): Promise<OutboxRow[]>;
  /**
   * Takes the longest-due pending row and pushes next_attempt_at to leaseUntil,
   * so no other dispatcher sends it meanwhile. If this process dies, the row
   * simply becomes due again.
   */
  claimDueOutbox(now: string, leaseUntil: string): Promise<OutboxRow | null>;
  /**
   * Records the result of attempt number `attempt.attempts`. Applies only while
   * the row is pending and that attempt is the next one, so delivered and failed
   * are final and a late or repeated result is ignored (returns null).
   */
  recordOutboxAttempt(id: string, attempt: OutboxAttempt): Promise<OutboxRow | null>;

  getImportRun(sourceHash: string): Promise<ImportRunRow | null>;
  insertImportRun(row: ImportRunRow): Promise<boolean>;
  updateImportRun(
    id: string,
    counts: Pick<ImportRunRow, 'imported_workouts' | 'imported_sets'>,
  ): Promise<ImportRunRow>;
}

export interface GymRepository {
  readonly storage: 'postgres' | 'memory';
  /**
   * The only way to touch data: every write in `work` is kept, or, if it
   * throws, none are. Do not nest calls or do network I/O inside `work`.
   */
  transaction<T>(work: (tx: GymTx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
