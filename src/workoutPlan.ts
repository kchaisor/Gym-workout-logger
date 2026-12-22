import type { SetRow, TemplateView } from './api';
// The server's own matching rule, so "bench Press" here and "Bench press" there are one lift.
import { cleanName, nameKey } from './server/names';

export type PlannedExercise = {
  key: string;
  name: string;
  /** The template's standing note for this lift. */
  cue: string | null;
  sets: SetRow[];
};

/** Same order as the server: set number, then time logged. */
function inOrder(a: SetRow, b: SetRow): number {
  return a.set_number - b.set_number || a.created_at.localeCompare(b.created_at);
}

/** Adds a set, or replaces the one with its id. */
export function withSet(sets: SetRow[], set: SetRow): SetRow[] {
  return [...sets.filter((item) => item.id !== set.id), set].sort(inOrder);
}

/** The day's exercises: the template's, then others already logged, then ones just picked. */
export function planExercises(
  template: Pick<TemplateView, 'exercises'> | null,
  sets: SetRow[],
  added: string[],
): PlannedExercise[] {
  const plan = new Map<string, PlannedExercise>();
  const include = (name: string, cue: string | null = null) => {
    const key = nameKey(name);
    const planned = plan.get(key) ?? { key, name: cleanName(name), cue, sets: [] };
    plan.set(key, planned);
    return planned;
  };
  for (const item of template?.exercises ?? []) include(item.exercise_name, item.default_notes);
  const byTime = [...sets].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const set of byTime) include(set.exercise_name).sets.push(set);
  for (const name of added) include(name);
  return [...plan.values()].map((item) => ({ ...item, sets: item.sets.sort(inOrder) }));
}

/** Where to pick up: the lift logged most recently, or the first one. */
export function currentExerciseKey(plan: PlannedExercise[]): string | null {
  const latest = plan
    .flatMap((item) => item.sets)
    .reduce<SetRow | null>((a, b) => (a && a.created_at >= b.created_at ? a : b), null);
  return latest?.exercise_key ?? plan[0]?.key ?? null;
}

/** Distinct names in alphabetical order; the first spelling given wins. */
export function uniqueNames(names: string[]): string[] {
  const byKey = new Map<string, string>();
  for (const name of names) {
    if (!byKey.has(nameKey(name))) byKey.set(nameKey(name), cleanName(name));
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}
