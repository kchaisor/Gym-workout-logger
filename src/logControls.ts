import type { SetEntry } from './types';

export const MAX_WEIGHT = 1000;
export const MAX_REPS = 999;

export function stepStickyWeight(weight: number, delta: number): number {
  return Math.min(MAX_WEIGHT, Math.max(0, Math.round((weight + delta) * 100) / 100));
}

export function stepStickyReps(reps: number, delta: number): number {
  return Math.min(MAX_REPS, Math.max(0, reps + delta));
}

/** Typed weight or reps. Accepts a comma as the decimal mark; null when not usable. */
export function parseEntry(raw: string, kind: 'weight' | 'reps'): number | null {
  const text = raw.trim().replace(',', '.');
  if (kind === 'reps') {
    if (!/^\d+$/.test(text)) return null;
    const reps = Number(text);
    return reps >= 1 && reps <= MAX_REPS ? reps : null;
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const weight = Math.round(Number(text) * 100) / 100;
  return weight <= MAX_WEIGHT ? weight : null;
}

export function removeSetEntry(entries: SetEntry[], id: string): SetEntry[] {
  return entries.filter((set) => set.id !== id);
}

export function restoreSetEntry(entries: SetEntry[], entry: SetEntry): SetEntry[] {
  if (entries.some((set) => set.id === entry.id)) return entries;
  return [...entries, entry].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
  );
}
