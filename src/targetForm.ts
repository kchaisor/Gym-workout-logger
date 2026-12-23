import type { TargetBody, TargetRow } from './api';
import { parseNumber, parseRpe, type Parsed } from './setDraft';

export type TargetForm = {
  exercise: string;
  weight: string;
  sets: string;
  reps: string;
  rpe: string;
  notes: string;
};

export function targetForm(target: TargetRow | null): TargetForm {
  return {
    exercise: target?.exercise_name ?? '',
    weight: target ? String(target.target_weight) : '',
    sets: target ? String(target.target_sets) : '3',
    reps: target ? String(target.target_reps) : '',
    rpe: target?.target_rpe ? String(target.target_rpe) : '',
    notes: target?.notes ?? '',
  };
}

function wholeFromOne(text: string): number | null {
  const value = parseNumber(text);
  return value !== null && Number.isInteger(value) && value >= 1 ? value : null;
}

export function parseTarget(form: TargetForm): Parsed<TargetBody> {
  const exercise_name = form.exercise.trim();
  if (!exercise_name) return { ok: false, error: 'Name the exercise' };
  const target_weight = parseNumber(form.weight);
  if (target_weight === null) {
    return { ok: false, error: 'Enter the weight in kg (0 for bodyweight)' };
  }
  const target_sets = wholeFromOne(form.sets);
  const target_reps = wholeFromOne(form.reps);
  if (target_sets === null || target_reps === null) {
    return { ok: false, error: 'Sets and reps must be whole numbers from 1' };
  }
  const target_rpe = parseRpe(form.rpe);
  if (target_rpe === undefined) {
    return { ok: false, error: 'RPE goes from 1 to 10, or leave it blank' };
  }
  return {
    ok: true,
    value: {
      exercise_name,
      target_weight,
      target_sets,
      target_reps,
      target_rpe,
      notes: form.notes.trim() || null,
      source: 'manual',
    },
  };
}
