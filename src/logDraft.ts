import type { LogDraft } from './types';

export const emptyLogDraft = (): LogDraft => ({
  sessionId: null,
  stickyByExercise: {},
  extraSetRows: {},
  restTimer: null,
});

/**
 * Reset the draft when the open session changes. Values set up before the first
 * set carry into the session that set starts.
 */
export function logDraftForSession(current: LogDraft | undefined, sessionId: string | null): LogDraft {
  const base = current ?? emptyLogDraft();
  if (sessionId === base.sessionId) return base;
  if (base.sessionId === null) return { ...base, sessionId };
  return {
    sessionId,
    stickyByExercise: {},
    extraSetRows: {},
    restTimer: null,
  };
}

export function stickyForExercise(
  draft: LogDraft,
  exerciseId: string,
  fallbackWeight: number,
  fallbackReps: number,
): { weight: number; reps: number } {
  const saved = draft.stickyByExercise[exerciseId];
  // Older versions could store 0 reps, which can never be logged.
  if (saved && saved.reps > 0) return saved;
  return { weight: fallbackWeight, reps: fallbackReps };
}

export function setStickyForExercise(
  draft: LogDraft,
  exerciseId: string,
  sticky: { weight: number; reps: number },
): LogDraft {
  return {
    ...draft,
    stickyByExercise: {
      ...draft.stickyByExercise,
      [exerciseId]: sticky,
    },
  };
}

export function rowCountForExercise(
  draft: LogDraft,
  exerciseId: string,
  plannedSets: number,
  loggedCount: number,
): number {
  const extra = draft.extraSetRows[exerciseId] ?? 0;
  return Math.max(plannedSets + extra, loggedCount, 1);
}

export function addExtraSetRow(draft: LogDraft, exerciseId: string): LogDraft {
  const extra = (draft.extraSetRows[exerciseId] ?? 0) + 1;
  return {
    ...draft,
    extraSetRows: { ...draft.extraSetRows, [exerciseId]: extra },
  };
}
