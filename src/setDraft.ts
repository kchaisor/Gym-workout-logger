import type { ExerciseSession, SetRow, SetValues, TargetRow } from './api';
import { formatNumber } from './format';

/** What the set form holds: text, because half-typed numbers are not numbers yet. */
export type SetDraft = { weight: string; reps: string; rpe: string; notes: string };

const EMPTY: SetDraft = { weight: '', reps: '', rpe: '', notes: '' };

type Performed = Pick<SetRow, 'weight_kg' | 'reps' | 'rpe'>;

function draftOf(set: Performed): SetDraft {
  return {
    ...EMPTY,
    weight: String(set.weight_kg),
    reps: String(set.reps),
    rpe: set.rpe === null ? '' : String(set.rpe),
  };
}

export function draftFromTarget(target: TargetRow): SetDraft {
  return draftOf({
    weight_kg: target.target_weight,
    reps: target.target_reps,
    rpe: target.target_rpe,
  });
}

export function draftFromSet(set: SetRow): SetDraft {
  return { ...draftOf(set), notes: set.notes ?? '' };
}

/** The last session of this exercise other than the workout under way. */
export function previousSession(
  sessions: ExerciseSession[],
  workoutId: string,
): ExerciseSession | null {
  return sessions.find((session) => session.workout_id !== workoutId) ?? null;
}

/**
 * What to offer for the next set: repeat the set just done today, else Liftwright's target,
 * else how last session began.
 */
export function suggestSet(
  logged: Performed[],
  target: TargetRow | null,
  previous: { sets: Performed[] } | null,
): SetDraft {
  const lastToday = logged.at(-1);
  if (lastToday) return draftOf(lastToday);
  if (target) return draftFromTarget(target);
  const opener = previous?.sets[0];
  return opener ? draftOf(opener) : EMPTY;
}

/** iPhone keypads type a comma for the decimal point in some regions. */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(trimmed) ? Number(trimmed) : null;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseRpe(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const rpe = parseNumber(text);
  return rpe !== null && rpe >= 1 && rpe <= 10 ? rpe : undefined;
}

export function parseSet(draft: SetDraft): Parsed<SetValues> {
  const weight_kg = parseNumber(draft.weight);
  if (weight_kg === null) return { ok: false, error: 'Enter the weight in kg (0 for bodyweight)' };
  const reps = parseNumber(draft.reps);
  if (reps === null || !Number.isInteger(reps)) {
    return { ok: false, error: 'Enter reps as a whole number' };
  }
  const rpe = parseRpe(draft.rpe);
  if (rpe === undefined) return { ok: false, error: 'RPE goes from 1 to 10, or leave it blank' };
  return { ok: true, value: { weight_kg, reps, rpe, notes: draft.notes.trim() || null } };
}

/** The − and + buttons. A blank or half-typed field counts from zero. */
export function step(text: string, delta: number): string {
  const next = Math.max(0, (parseNumber(text) ?? 0) + delta);
  return String(Math.round(next * 100) / 100);
}

export function describeTarget(target: TargetRow): string {
  const load = target.target_weight ? `${formatNumber(target.target_weight)} kg` : 'Bodyweight';
  const rpe = target.target_rpe === null ? '' : ` · RPE ${target.target_rpe}`;
  return `${load} · ${target.target_sets} × ${target.target_reps}${rpe}`;
}
