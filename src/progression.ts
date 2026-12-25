import { trimNum } from './ids';
import type { SetEntry } from './types';

export type ProgressionBadge =
  | { kind: 'earn-weight'; label: string; suggestedWeight: number }
  | { kind: 'add-reps'; label: string }
  | { kind: 'match'; label: string };

const WEIGHT_STEP_KG = 2.5;

/** Compact set list for subtitles, e.g. 80×8, 80×8, 80×7 */
export function formatLastSetsCompact(sets: SetEntry[]): string {
  if (sets.length > 0 && sets.every((set) => set.weight === 0)) {
    return `${sets.map((set) => set.reps).join(', ')} reps`;
  }
  return sets.map((set) => `${trimNum(set.weight)}×${set.reps}`).join(', ');
}

/**
 * Double-progression hint from the last session's sets at a working weight.
 * When every set hit the top rep target, suggest +2.5 kg; otherwise nudge extra reps.
 */
export function progressionBadge(lastSets: SetEntry[]): ProgressionBadge | null {
  if (lastSets.length === 0) return null;

  const workingWeight = lastSets[0].weight;
  // Bodyweight lifts progress by reps, not by adding the first 2.5 kg.
  if (workingWeight === 0) return null;
  const sameWeight = lastSets.every((set) => set.weight === workingWeight);
  if (!sameWeight) return null;

  const targetReps = Math.max(...lastSets.map((set) => set.reps));
  const minReps = Math.min(...lastSets.map((set) => set.reps));
  const setCount = lastSets.length;

  if (lastSets.every((set) => set.reps >= targetReps)) {
    const suggested = workingWeight + WEIGHT_STEP_KG;
    return {
      kind: 'earn-weight',
      label: `Try ${trimNum(suggested)} kg`,
      suggestedWeight: suggested,
    };
  }

  if (minReps < targetReps) {
    const gap = targetReps - minReps;
    return {
      kind: 'add-reps',
      label: `Aim for ${setCount} × ${targetReps} (+${gap} rep${gap === 1 ? '' : 's'})`,
    };
  }

  return {
    kind: 'match',
    label: `Match ${trimNum(workingWeight)} kg, +1 rep`,
  };
}
