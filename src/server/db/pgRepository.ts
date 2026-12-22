import pg from 'pg';
import { migrate } from './migrate.js';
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

const { DATE, INT8, TIMESTAMPTZ } = pg.types.builtins;
const parseTimestamp = pg.types.getTypeParser(TIMESTAMPTZ) as unknown as (value: string) => Date;

/** Makes rows match repository.ts: ISO timestamps, YYYY-MM-DD days, numeric counts. */
const rowTypes: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') => {
    if (oid === TIMESTAMPTZ) return (value: string) => parseTimestamp(value).toISOString();
    if (oid === DATE) return (value: string) => value;
    if (oid === INT8) return Number;
    return pg.types.getTypeParser(oid, format as 'text');
  }) as typeof pg.types.getTypeParser,
};

/** Column names come from our own typed row objects, never from request keys. */
function columnsOf(row: object): string[] {
  return Object.entries(row)
    .filter(([, value]) => value !== undefined)
    .map(([column]) => column);
}

class PgTx implements GymTx {
  constructor(private readonly client: pg.PoolClient) {}

  private async rows<T extends object>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(sql, params)).rows;
  }

  private async first<T extends object>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.rows<T>(sql, params))[0] ?? null;
  }

  /** ON CONFLICT without a target covers the primary key and any unique key. */
  private async insert(table: string, row: object): Promise<boolean> {
    const columns = columnsOf(row);
    const values = columns.map((column) => (row as Record<string, unknown>)[column]);
    const result = await this.client.query(
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})
       ON CONFLICT DO NOTHING`,
      values,
    );
    return result.rowCount === 1;
  }

  private update<T extends object>(
    table: string,
    id: string,
    patch: object,
  ): Promise<T | null> {
    const columns = columnsOf(patch);
    const values = columns.map((column) => (patch as Record<string, unknown>)[column]);
    return this.first<T>(
      `UPDATE ${table} SET ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')}
       WHERE id = $1 RETURNING *`,
      [id, ...values],
    );
  }

  async ensureExercise(row: ExerciseRow): Promise<ExerciseRow> {
    await this.insert('exercises', row);
    const saved = await this.first<ExerciseRow>('SELECT * FROM exercises WHERE name_key = $1', [
      row.name_key,
    ]);
    return saved!;
  }

  async setExerciseDefaultNotes(id: string, notes: string | null, updatedAt: string) {
    await this.update('exercises', id, { default_notes: notes, updated_at: updatedAt });
  }

  listTemplates() {
    return this.rows<TemplateRow>(
      'SELECT * FROM workout_templates ORDER BY sort_order, created_at, id COLLATE "C"',
    );
  }

  getTemplate(id: string) {
    return this.first<TemplateRow>('SELECT * FROM workout_templates WHERE id = $1', [id]);
  }

  insertTemplate(row: TemplateRow) {
    return this.insert('workout_templates', row);
  }

  updateTemplate(id: string, patch: TemplatePatch) {
    return this.update<TemplateRow>('workout_templates', id, patch);
  }

  async deleteTemplate(id: string) {
    const result = await this.client.query('DELETE FROM workout_templates WHERE id = $1', [id]);
    return result.rowCount === 1;
  }

  listTemplateExercises(templateIds: string[]) {
    return this.rows<TemplateExerciseView>(
      `SELECT te.*, e.name AS exercise_name, e.default_notes
       FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
       WHERE te.template_id = ANY($1)
       ORDER BY te.sort_order, te.created_at, te.id COLLATE "C"`,
      [templateIds],
    );
  }

  insertTemplateExercise(row: TemplateExerciseRow) {
    return this.insert('template_exercises', row);
  }

  async updateTemplateExercise(
    id: string,
    patch: Pick<TemplateExerciseRow, 'sort_order' | 'retired'>,
  ) {
    await this.update('template_exercises', id, patch);
  }

  async listWorkouts(options: { limit: number; offset: number; includeDeleted: boolean }) {
    const where = options.includeDeleted ? '' : 'WHERE deleted_at IS NULL';
    const rows = await this.rows<WorkoutRow>(
      `SELECT * FROM workouts ${where}
       ORDER BY workout_date DESC, started_at DESC, id COLLATE "C" DESC
       LIMIT $1 OFFSET $2`,
      [options.limit, options.offset],
    );
    const count = await this.first<{ total: number }>(
      `SELECT count(*) AS total FROM workouts ${where}`,
    );
    return { rows, total: count!.total };
  }

  getWorkout(id: string) {
    return this.first<WorkoutRow>('SELECT * FROM workouts WHERE id = $1', [id]);
  }

  lockWorkout(id: string) {
    return this.first<WorkoutRow>('SELECT * FROM workouts WHERE id = $1 FOR UPDATE', [id]);
  }

  insertWorkout(row: WorkoutRow) {
    return this.insert('workouts', row);
  }

  updateWorkout(id: string, patch: WorkoutPatch) {
    return this.update<WorkoutRow>('workouts', id, patch);
  }

  listSets(workoutIds: string[]) {
    return this.rows<SetRow>(
      `SELECT * FROM workout_sets
       WHERE deleted_at IS NULL AND workout_id = ANY($1)
       ORDER BY set_number, created_at, id COLLATE "C"`,
      [workoutIds],
    );
  }

  listLoggedSets(exerciseKeys?: string[]) {
    return this.rows<LoggedSetRow>(
      `SELECT s.*, w.name AS workout_name, w.workout_date,
              w.started_at AS workout_started_at, w.completed_at AS workout_completed_at
       FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
       WHERE s.deleted_at IS NULL AND w.deleted_at IS NULL
         AND ($1::text[] IS NULL OR s.exercise_key = ANY($1))
       ORDER BY w.workout_date, w.started_at, w.id COLLATE "C",
                s.set_number, s.created_at, s.id COLLATE "C"`,
      [exerciseKeys ?? null],
    );
  }

  getSet(id: string) {
    return this.first<SetRow>('SELECT * FROM workout_sets WHERE id = $1', [id]);
  }

  insertSet(row: SetRow) {
    return this.insert('workout_sets', row);
  }

  updateSet(id: string, patch: SetPatch) {
    return this.update<SetRow>('workout_sets', id, patch);
  }

  listTargets() {
    return this.rows<TargetRow>(
      'SELECT * FROM progression_targets ORDER BY exercise_key COLLATE "C"',
    );
  }

  getTarget(exerciseKey: string) {
    return this.first<TargetRow>('SELECT * FROM progression_targets WHERE exercise_key = $1', [
      exerciseKey,
    ]);
  }

  async upsertTarget(row: TargetRow): Promise<TargetRow> {
    const saved = await this.first<TargetRow>(
      `INSERT INTO progression_targets
         (id, exercise_name, exercise_key, target_weight, target_reps, target_sets,
          target_rpe, notes, source, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (exercise_key) DO UPDATE SET
         exercise_name = EXCLUDED.exercise_name,
         target_weight = EXCLUDED.target_weight,
         target_reps = EXCLUDED.target_reps,
         target_sets = EXCLUDED.target_sets,
         target_rpe = EXCLUDED.target_rpe,
         notes = EXCLUDED.notes,
         source = EXCLUDED.source,
         updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [
        row.id,
        row.exercise_name,
        row.exercise_key,
        row.target_weight,
        row.target_reps,
        row.target_sets,
        row.target_rpe,
        row.notes,
        row.source,
        row.updated_at,
      ],
    );
    return saved!;
  }

  insertOutbox(row: OutboxRow) {
    return this.insert('webhook_outbox', row);
  }

  getOutboxByKey(idempotencyKey: string) {
    return this.first<OutboxRow>('SELECT * FROM webhook_outbox WHERE idempotency_key = $1', [
      idempotencyKey,
    ]);
  }

  listOutbox(options: { status?: OutboxStatus; limit: number }) {
    return this.rows<OutboxRow>(
      `SELECT * FROM webhook_outbox
       WHERE $1::text IS NULL OR status = $1
       ORDER BY created_at DESC, id COLLATE "C" DESC LIMIT $2`,
      [options.status ?? null, options.limit],
    );
  }

  claimDueOutbox(now: string, leaseUntil: string) {
    return this.first<OutboxRow>(
      `UPDATE webhook_outbox SET next_attempt_at = $2
       WHERE id = (
         SELECT id FROM webhook_outbox
         WHERE status = 'pending' AND next_attempt_at <= $1
         ORDER BY next_attempt_at, created_at, id COLLATE "C"
         LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING *`,
      [now, leaseUntil],
    );
  }

  recordOutboxAttempt(id: string, attempt: OutboxAttempt) {
    return this.first<OutboxRow>(
      `UPDATE webhook_outbox
       SET status = $2, attempts = $3, next_attempt_at = $4, last_error = $5, delivered_at = $6
       WHERE id = $1 AND status = 'pending' AND attempts = $3 - 1
       RETURNING *`,
      [
        id,
        attempt.status,
        attempt.attempts,
        attempt.next_attempt_at,
        attempt.last_error,
        attempt.delivered_at,
      ],
    );
  }

  getImportRun(sourceHash: string) {
    return this.first<ImportRunRow>('SELECT * FROM import_runs WHERE source_hash = $1', [
      sourceHash,
    ]);
  }

  insertImportRun(row: ImportRunRow) {
    return this.insert('import_runs', row);
  }

  async updateImportRun(
    id: string,
    counts: Pick<ImportRunRow, 'imported_workouts' | 'imported_sets'>,
  ): Promise<ImportRunRow> {
    return (await this.update<ImportRunRow>('import_runs', id, counts))!;
  }
}

export class PgGymRepository implements GymRepository {
  readonly storage = 'postgres';

  private constructor(private readonly pool: pg.Pool) {}

  /** Connects and brings the schema up to date before returning. */
  static async connect(config: pg.PoolConfig): Promise<PgGymRepository> {
    const pool = new pg.Pool({ ...config, types: rowTypes });
    // Without a listener, a dropped idle connection would crash the process.
    pool.on('error', (error) => console.error('Idle Postgres connection failed:', error.message));
    try {
      await migrate(pool);
    } catch (error) {
      await pool.end();
      throw error;
    }
    return new PgGymRepository(pool);
  }

  async transaction<T>(work: (tx: GymTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const value = await work(new PgTx(client));
      await client.query('COMMIT');
      return value;
    } catch (error) {
      // A connection that cannot roll back must not go back into the pool.
      await client.query('ROLLBACK').catch((rollbackError: Error) => {
        broken = rollbackError;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
