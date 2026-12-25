import type { HeaviestSet, SetEntry } from './types';

/** Heavier = more weight, then more reps at that weight. */
export function isHeavier(a: HeaviestSet, b: HeaviestSet | null | undefined): boolean {
  return !b || a.weight > b.weight || (a.weight === b.weight && a.reps > b.reps);
}

export function heaviestMap(sets: SetEntry[]): Map<string, HeaviestSet> {
  const map = new Map<string, HeaviestSet>();
  for (const set of sets) {
    if (isHeavier(set, map.get(set.programExerciseId))) {
      map.set(set.programExerciseId, { weight: set.weight, reps: set.reps });
    }
  }
  return map;
}
