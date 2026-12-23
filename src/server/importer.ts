import { createHash, randomUUID } from 'node:crypto';
import type { BackupPayload, GymState } from '../v1Types.js';
import { isDateKey, toDateKey, toInstant } from './dates.js';
import type {
  GymTx,
  ImportRunRow,
  SetRow,
  TemplateExerciseRow,
  TemplateRow,
  WorkoutRow,
} from './db/repository.js';
import { badRequest } from './errors.js';
import { ensureExercise } from './exercises.js';
import { cleanName, nameKey } from './names.js';
import { isRecord } from './validate.js';

/** The parts of a v1 export that become v2 rows. */
type History = Pick<
  GymState & BackupPayload,
  'program' | 'categories' | 'programExercises' | 'sessions' | 'setEntries' | 'exerciseNotes'
>;

type Stamps = 'created_at' | 'updated_at';

/** Rows ready to insert, apart from exercise ids and timestamps only the import run knows. */
export type ImportPlan = {
  sourceHash: string;
  templates: Array<Omit<TemplateRow, Stamps>>;
  templateExercises: Array<
    Omit<TemplateExerciseRow, 'exercise_id' | 'created_at'> & { exercise_name: string }
  >;
  workouts: Array<Omit<WorkoutRow, Stamps>>;
  sets: Array<Omit<SetRow, 'exercise_id' | 'updated_at'>>;
  /** Anything in the file that could not be carried over, in plain English. */
  warnings: string[];
};

export type ImportResult = {
  alreadyImported: boolean;
  importRun: ImportRunRow;
  importedWorkouts: number;
  importedSets: number;
  warnings: string[];
};

const MAX_INTEGER = 2_147_483_647;
/** Years of daily training still fit; a crafted file cannot fill the database. */
const MAX_IMPORT_ROWS = {
  categories: 200,
  programExercises: 2_000,
  sessions: 20_000,
  setEntries: 200_000,
  exerciseNotes: 50_000,
} as const;

/** Postgres cannot store NUL characters in text. */
function text(row: Record<string, unknown>, field: string, where: string): string {
  const value = row[field];
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`${where} is missing ${field}`);
  return value.replaceAll('\0', '');
}

function number(row: Record<string, unknown>, field: string, where: string): number {
  const value = row[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw badRequest(`${where} is missing ${field}`);
  }
  return value;
}

function order(row: Record<string, unknown>, where: string): number {
  const value = Math.trunc(number(row, 'sortOrder', where));
  return Math.min(Math.max(value, 0), MAX_INTEGER);
}

function instant(row: Record<string, unknown>, field: string, where: string): string {
  const value = toInstant(row[field]);
  if (!value) throw badRequest(`${where} has a bad ${field}`);
  return value;
}

function rows<T extends { id: string }>(
  source: Record<string, unknown>,
  field: string,
  read: (row: Record<string, unknown>, where: string) => T,
): T[] {
  const list = source[field];
  if (!Array.isArray(list)) throw badRequest(`Not a gym export: ${field} is missing`);
  const max = MAX_IMPORT_ROWS[field as keyof typeof MAX_IMPORT_ROWS];
  if (max !== undefined && list.length > max) {
    throw badRequest(`${field} has more than ${max} rows`);
  }
  return list
    .map((item: unknown, index) => {
      const where = `${field}[${index}]`;
      if (!isRecord(item)) throw badRequest(`${where} is not an object`);
      return read(item, where);
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * Validates either v1 shape: a `version: 1` backup file or the raw app state.
 * Both come out identical for the same history, since the fields that differ
 * (exportedAt, prefs, logDraft) are not workout history.
 */
function readHistory(raw: unknown): History {
  if (!isRecord(raw)) throw badRequest('Not a gym export: expected a JSON object');
  if (raw.version !== undefined && raw.version !== 1) {
    throw badRequest('Unsupported backup version: only version 1 exports can be imported');
  }
  if (!isRecord(raw.program)) throw badRequest('Not a gym export: program is missing');

  const notes = new Map<string, History['exerciseNotes'][number]>();
  const notesSource = Array.isArray(raw.exerciseNotes) ? (raw.exerciseNotes as unknown[]) : [];
  if (notesSource.length > MAX_IMPORT_ROWS.exerciseNotes) {
    throw badRequest(`exerciseNotes has more than ${MAX_IMPORT_ROWS.exerciseNotes} rows`);
  }
  for (const item of notesSource) {
    // v1 ignores incomplete and repeated notes, so the importer does too.
    if (!isRecord(item) || typeof item.text !== 'string') continue;
    const { sessionId, programExerciseId } = item;
    if (typeof sessionId !== 'string' || typeof programExerciseId !== 'string') continue;
    const key = JSON.stringify([sessionId, programExerciseId]);
    const note = item.text.replaceAll('\0', '').trim();
    if (note && !notes.has(key)) notes.set(key, { sessionId, programExerciseId, text: note });
  }

  return {
    program: {
      id: text(raw.program, 'id', 'program'),
      title: text(raw.program, 'title', 'program'),
      locked: raw.program.locked === true,
      updatedAt: text(raw.program, 'updatedAt', 'program'),
    },
    categories: rows(raw, 'categories', (row, where) => ({
      id: text(row, 'id', where),
      programId: text(row, 'programId', where),
      name: text(row, 'name', where),
      sortOrder: order(row, where),
    })),
    programExercises: rows(raw, 'programExercises', (row, where) => ({
      id: text(row, 'id', where),
      categoryId: text(row, 'categoryId', where),
      name: text(row, 'name', where),
      sortOrder: order(row, where),
      retired: row.retired === true,
    })),
    sessions: rows(raw, 'sessions', (row, where) => {
      const startedAt = instant(row, 'startedAt', where);
      const ended = row.endedAt !== undefined && row.endedAt !== null;
      return {
        id: text(row, 'id', where),
        programId: text(row, 'programId', where),
        // The oldest v1 exports have no date.
        date: isDateKey(row.date) ? row.date : toDateKey(new Date(startedAt)),
        startedAt,
        ...(ended ? { endedAt: instant(row, 'endedAt', where) } : {}),
      };
    }),
    setEntries: rows(raw, 'setEntries', (row, where) => ({
      id: text(row, 'id', where),
      sessionId: text(row, 'sessionId', where),
      programExerciseId: text(row, 'programExerciseId', where),
      weight: number(row, 'weight', where),
      reps: number(row, 'reps', where),
      sortOrder: order(row, where),
      createdAt: instant(row, 'createdAt', where),
    })),
    exerciseNotes: [...notes.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, note]) => note),
  };
}

/** readHistory fixes key order and sorts rows, so equal histories hash equally. */
function hashHistory(history: History): string {
  return createHash('sha256').update(JSON.stringify(history)).digest('hex');
}

/** Pure: turns a v1 export into v2 rows without touching storage or the clock. */
export function parseHistory(raw: unknown): ImportPlan {
  const history = readHistory(raw);
  const warnings: string[] = [];
  const categories = new Map(
    [...history.categories].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => [c.id, c]),
  );
  const exercises = new Map(history.programExercises.map((item) => [item.id, item]));
  const sessionIds = new Set(history.sessions.map((session) => session.id));

  const goodSets = history.setEntries.filter((set) => {
    const label = `Skipped set ${set.id}`;
    if (!sessionIds.has(set.sessionId)) {
      warnings.push(`${label}: its workout is not in the file`);
    } else if (!exercises.has(set.programExerciseId)) {
      warnings.push(`${label}: its exercise is not in the file`);
    } else if (set.weight < 0 || set.reps < 0 || set.reps > MAX_INTEGER || !Number.isInteger(set.reps)) {
      warnings.push(`${label}: ${set.weight} kg × ${set.reps} is not a real set`);
    } else {
      return true;
    }
    return false;
  });

  // v1 keeps one workout open at a time. Only the latest can still be under way;
  // an older one without an end was simply never closed.
  const latest = [...history.sessions].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)).at(-1);

  const workouts: ImportPlan['workouts'] = [];
  const sets: ImportPlan['sets'] = [];
  for (const session of history.sessions) {
    const entries = goodSets
      .filter((set) => set.sessionId === session.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : 1));
    const usedCategories = new Set(
      entries.map((set) => exercises.get(set.programExerciseId)!.categoryId),
    );
    const templates = [...categories.values()].filter((item) => usedCategories.has(item.id));

    const notes = new Map(
      history.exerciseNotes
        .filter((note) => note.sessionId === session.id)
        .map((note) => [note.programExerciseId, note.text]),
    );
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const exercise = exercises.get(entry.programExerciseId)!;
      const key = nameKey(exercise.name);
      const setNumber = (counts.get(key) ?? 0) + 1;
      counts.set(key, setNumber);
      sets.push({
        id: entry.id,
        workout_id: session.id,
        exercise_name: cleanName(exercise.name),
        exercise_key: key,
        set_number: setNumber,
        weight_kg: entry.weight,
        reps: entry.reps,
        rpe: null,
        // An exercise's note for the day sits on its first set of that day.
        notes: notes.get(entry.programExerciseId) ?? null,
        deleted_at: null,
        created_at: entry.createdAt,
      });
      notes.delete(entry.programExerciseId);
    }

    // Notes on exercises with no sets that day are kept on the workout itself.
    const leftover = [...notes].map(([exerciseId, note]) => {
      const name = exercises.get(exerciseId)?.name;
      return name ? `${name}: ${note}` : note;
    });
    const lastSetAt = entries.reduce(
      (last, set) => (set.createdAt > last ? set.createdAt : last),
      session.startedAt,
    );
    workouts.push({
      id: session.id,
      template_id: templates.length === 1 ? templates[0].id : null,
      name: templates.map((item) => item.name).join(' + ') || history.program.title,
      workout_date: session.date,
      started_at: session.startedAt,
      completed_at: session.endedAt ?? (session === latest ? null : lastSetAt),
      notes: leftover.join('\n') || null,
      deleted_at: null,
    });
  }

  for (const note of history.exerciseNotes) {
    if (!sessionIds.has(note.sessionId)) {
      warnings.push(`Skipped note "${note.text}": its workout is not in the file`);
    }
  }

  return {
    sourceHash: hashHistory(history),
    templates: [...categories.values()].map((category) => ({
      id: category.id,
      name: category.name,
      sort_order: category.sortOrder,
      locked: history.program.locked,
    })),
    templateExercises: history.programExercises.flatMap((item) => {
      if (!categories.has(item.categoryId)) {
        warnings.push(`Left ${item.name} out of the templates: its day is not in the file`);
        return [];
      }
      return [
        {
          id: item.id,
          template_id: item.categoryId,
          exercise_name: item.name,
          sort_order: item.sortOrder,
          retired: item.retired === true,
        },
      ];
    }),
    workouts,
    sets,
    warnings,
  };
}

/**
 * Writes the plan inside the caller's transaction. The same history is only ever
 * imported once (source_hash). Rows keep their v1 ids, so a later export that
 * overlaps an earlier one adds just what is new and never overwrites v2 edits.
 * Imported workouts are old news and queue no Liftwright events.
 */
export async function importHistory(
  tx: GymTx,
  plan: ImportPlan,
  now: string,
): Promise<ImportResult> {
  const run: ImportRunRow = {
    id: randomUUID(),
    source_hash: plan.sourceHash,
    imported_workouts: 0,
    imported_sets: 0,
    created_at: now,
  };
  // Claiming the hash first makes a simultaneous second import wait, then see it.
  if (!(await tx.insertImportRun(run))) {
    return {
      alreadyImported: true,
      importRun: (await tx.getImportRun(plan.sourceHash))!,
      importedWorkouts: 0,
      importedSets: 0,
      warnings: [],
    };
  }

  const exerciseIds = new Map<string, string>();
  const exerciseId = async (name: string): Promise<string> => {
    const key = nameKey(name);
    const known = exerciseIds.get(key);
    if (known) return known;
    const { id } = await ensureExercise(tx, name, now);
    exerciseIds.set(key, id);
    return id;
  };

  for (const template of plan.templates) {
    await tx.insertTemplate({ ...template, created_at: now, updated_at: now });
  }
  for (const { exercise_name, ...item } of plan.templateExercises) {
    await tx.insertTemplateExercise({
      ...item,
      exercise_id: await exerciseId(exercise_name),
      created_at: now,
    });
  }
  let importedWorkouts = 0;
  for (const workout of plan.workouts) {
    const row = { ...workout, created_at: workout.started_at, updated_at: now };
    if (await tx.insertWorkout(row)) importedWorkouts += 1;
  }
  let importedSets = 0;
  for (const set of plan.sets) {
    const row = { ...set, exercise_id: await exerciseId(set.exercise_name), updated_at: now };
    if (await tx.insertSet(row)) importedSets += 1;
  }

  const importRun = await tx.updateImportRun(run.id, {
    imported_workouts: importedWorkouts,
    imported_sets: importedSets,
  });
  return { alreadyImported: false, importRun, importedWorkouts, importedSets, warnings: plan.warnings };
}
