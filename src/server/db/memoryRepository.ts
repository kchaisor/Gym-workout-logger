import type {
  ExerciseRow,
  GymRepository,
  GymTx,
  ImportRunRow,
  LoggedSetRow,
  OutboxAttempt,
  OutboxRow,
  OutboxStatus,
  SetPatch,
  SetRow,
  TargetRow,
  TemplateExerciseRow,
  TemplateExerciseView,
  TemplatePatch,
  TemplateRow,
  WorkoutPatch,
  WorkoutRow,
} from './repository.js';

export type MemoryData = {
  exercises: ExerciseRow[];
  templates: TemplateRow[];
  templateExercises: TemplateExerciseRow[];
  workouts: WorkoutRow[];
  sets: SetRow[];
  targets: TargetRow[];
  outbox: OutboxRow[];
  importRuns: ImportRunRow[];
};

function emptyData(): MemoryData {
  return {
    exercises: [],
    templates: [],
    templateExercises: [],
    workouts: [],
    sets: [],
    targets: [],
    outbox: [],
    importRuns: [],
  };
}

type Key = string | number;

/** Comparator over a tuple of keys, matching a multi-column ORDER BY. */
function by<T>(keys: (row: T) => Key[]): (a: T, b: T) => number {
  return (a, b) => {
    const left = keys(a);
    const right = keys(b);
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] < right[i]) return -1;
      if (left[i] > right[i]) return 1;
    }
    return 0;
  };
}

function copy<T extends object>(row: T | undefined): T | null {
  return row ? { ...row } : null;
}

function insert<T extends { id: string }>(rows: T[], row: T, uniqueKey?: keyof T): boolean {
  const taken = rows.some(
    (item) => item.id === row.id || (uniqueKey && item[uniqueKey] === row[uniqueKey]),
  );
  if (taken) return false;
  rows.push({ ...row });
  return true;
}

function update<T extends { id: string }>(rows: T[], id: string, patch: Partial<T>): T | null {
  const row = rows.find((item) => item.id === id);
  if (!row) return null;
  // Like SQL, only columns that are present change.
  for (const key of Object.keys(patch) as Array<keyof T>) {
    const value = patch[key];
    if (value !== undefined) row[key] = value as T[keyof T];
  }
  return { ...row };
}

class MemoryTx implements GymTx {
  constructor(private readonly data: MemoryData) {}

  async ensureExercise(row: ExerciseRow): Promise<ExerciseRow> {
    insert(this.data.exercises, row, 'name_key');
    return { ...this.data.exercises.find((item) => item.name_key === row.name_key)! };
  }

  async setExerciseDefaultNotes(id: string, notes: string | null, updatedAt: string) {
    update(this.data.exercises, id, { default_notes: notes, updated_at: updatedAt });
  }

  async listTemplates(): Promise<TemplateRow[]> {
    return this.data.templates
      .map((row) => ({ ...row }))
      .sort(by((row) => [row.sort_order, row.created_at, row.id]));
  }

  async getTemplate(id: string) {
    return copy(this.data.templates.find((row) => row.id === id));
  }

  async insertTemplate(row: TemplateRow) {
    return insert(this.data.templates, row);
  }

  async updateTemplate(id: string, patch: TemplatePatch) {
    return update(this.data.templates, id, patch);
  }

  async deleteTemplate(id: string) {
    const { data } = this;
    if (!data.templates.some((row) => row.id === id)) return false;
    data.templates = data.templates.filter((row) => row.id !== id);
    data.templateExercises = data.templateExercises.filter((row) => row.template_id !== id);
    for (const workout of data.workouts) {
      if (workout.template_id === id) workout.template_id = null;
    }
    return true;
  }

  async listTemplateExercises(templateIds: string[]): Promise<TemplateExerciseView[]> {
    return this.data.templateExercises
      .filter((row) => templateIds.includes(row.template_id))
      .map((row) => {
        const exercise = this.data.exercises.find((item) => item.id === row.exercise_id)!;
        return { ...row, exercise_name: exercise.name, default_notes: exercise.default_notes };
      })
      .sort(by((row) => [row.sort_order, row.created_at, row.id]));
  }

  async insertTemplateExercise(row: TemplateExerciseRow) {
    return insert(this.data.templateExercises, row);
  }

  async updateTemplateExercise(
    id: string,
    patch: Pick<TemplateExerciseRow, 'sort_order' | 'retired'>,
  ) {
    update(this.data.templateExercises, id, patch);
  }

  async listWorkouts(options: { limit: number; offset: number; includeDeleted: boolean }) {
    const rows = this.data.workouts
      .filter((row) => options.includeDeleted || row.deleted_at === null)
      .sort(by((row) => [row.workout_date, row.started_at, row.id]))
      .reverse();
    return {
      rows: rows
        .slice(options.offset, options.offset + options.limit)
        .map((row) => ({ ...row })),
      total: rows.length,
    };
  }

  async getWorkout(id: string) {
    return copy(this.data.workouts.find((row) => row.id === id));
  }

  /** Transactions already run one at a time, so there is nothing to lock. */
  async lockWorkout(id: string) {
    return this.getWorkout(id);
  }

  async insertWorkout(row: WorkoutRow) {
    return insert(this.data.workouts, row);
  }

  async updateWorkout(id: string, patch: WorkoutPatch) {
    return update(this.data.workouts, id, patch);
  }

  async listSets(workoutIds: string[]): Promise<SetRow[]> {
    return this.data.sets
      .filter((row) => row.deleted_at === null && workoutIds.includes(row.workout_id))
      .map((row) => ({ ...row }))
      .sort(by((row) => [row.set_number, row.created_at, row.id]));
  }

  async listLoggedSets(exerciseKeys?: string[]): Promise<LoggedSetRow[]> {
    const workouts = new Map(
      this.data.workouts.filter((row) => row.deleted_at === null).map((row) => [row.id, row]),
    );
    return this.data.sets
      .flatMap((row) => {
        const workout = workouts.get(row.workout_id);
        if (!workout || row.deleted_at !== null) return [];
        if (exerciseKeys && !exerciseKeys.includes(row.exercise_key)) return [];
        return [
          {
            ...row,
            workout_name: workout.name,
            workout_date: workout.workout_date,
            workout_started_at: workout.started_at,
            workout_completed_at: workout.completed_at,
          },
        ];
      })
      .sort(
        by((row) => [
          row.workout_date,
          row.workout_started_at,
          row.workout_id,
          row.set_number,
          row.created_at,
          row.id,
        ]),
      );
  }

  async getSet(id: string) {
    return copy(this.data.sets.find((row) => row.id === id));
  }

  async insertSet(row: SetRow) {
    return insert(this.data.sets, row);
  }

  async updateSet(id: string, patch: SetPatch) {
    return update(this.data.sets, id, patch);
  }

  async listTargets(): Promise<TargetRow[]> {
    return this.data.targets.map((row) => ({ ...row })).sort(by((row) => [row.exercise_key]));
  }

  async getTarget(exerciseKey: string) {
    return copy(this.data.targets.find((row) => row.exercise_key === exerciseKey));
  }

  async upsertTarget(row: TargetRow): Promise<TargetRow> {
    const existing = this.data.targets.find((item) => item.exercise_key === row.exercise_key);
    if (!existing) {
      this.data.targets.push({ ...row });
      return { ...row };
    }
    Object.assign(existing, row, { id: existing.id });
    return { ...existing };
  }

  async insertOutbox(row: OutboxRow) {
    return insert(this.data.outbox, row, 'idempotency_key');
  }

  async getOutboxByKey(idempotencyKey: string) {
    return copy(this.data.outbox.find((row) => row.idempotency_key === idempotencyKey));
  }

  async listOutbox(options: { status?: OutboxStatus; limit: number }): Promise<OutboxRow[]> {
    return this.data.outbox
      .filter((row) => !options.status || row.status === options.status)
      .map((row) => ({ ...row }))
      .sort(by((row) => [row.created_at, row.id]))
      .reverse()
      .slice(0, options.limit);
  }

  async claimDueOutbox(now: string, leaseUntil: string) {
    const [due] = this.data.outbox
      .filter((row) => row.status === 'pending' && row.next_attempt_at <= now)
      .sort(by((row) => [row.next_attempt_at, row.created_at, row.id]));
    return due ? update(this.data.outbox, due.id, { next_attempt_at: leaseUntil }) : null;
  }

  async recordOutboxAttempt(id: string, attempt: OutboxAttempt) {
    const row = this.data.outbox.find((item) => item.id === id);
    if (row?.status !== 'pending' || row.attempts !== attempt.attempts - 1) return null;
    return update(this.data.outbox, id, attempt);
  }

  async getImportRun(sourceHash: string) {
    return copy(this.data.importRuns.find((row) => row.source_hash === sourceHash));
  }

  async insertImportRun(row: ImportRunRow) {
    return insert(this.data.importRuns, row, 'source_hash');
  }

  async updateImportRun(
    id: string,
    counts: Pick<ImportRunRow, 'imported_workouts' | 'imported_sets'>,
  ): Promise<ImportRunRow> {
    return update(this.data.importRuns, id, counts)!;
  }
}

/**
 * Same behaviour as Postgres, held in memory: for tests and local dev only.
 * Transactions run one at a time against a copy that replaces the real data
 * only on success.
 */
export class MemoryGymRepository implements GymRepository {
  readonly storage = 'memory';
  private data: MemoryData;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(initial: MemoryData = emptyData()) {
    this.data = structuredClone(initial);
  }

  transaction<T>(work: (tx: GymTx) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const draft = structuredClone(this.data);
      const value = await work(new MemoryTx(draft));
      this.data = draft;
      return value;
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Copy of the committed data, for tests that branch from a known state. */
  snapshot(): MemoryData {
    return structuredClone(this.data);
  }

  async close(): Promise<void> {
    await this.queue;
  }
}
