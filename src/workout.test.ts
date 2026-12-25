import { describe, expect, it } from 'vitest';
import { defaultBackupPrefs } from './backupPrefs';
import { heaviestMap } from './heaviest';
import type { GymState, ProgramExercise, Session, SetEntry } from './types';
import {
  bestByExercise,
  estimatedMax,
  isStaleSession,
  lastTimeForExercise,
  liftHistories,
  newBestsBySession,
  sessionEndTime,
  sessionStats,
  suggestedCategoryId,
} from './workout';

function session(id: string, date: string, open = false): Session {
  return {
    id,
    programId: 'p',
    date,
    startedAt: `${date}T10:00:00.000Z`,
    ...(open ? {} : { endedAt: `${date}T11:00:00.000Z` }),
  };
}

let counter = 0;
function set(sessionId: string, exerciseId: string, weight: number, reps: number): SetEntry {
  counter += 1;
  return {
    id: `set-${counter}`,
    sessionId,
    programExerciseId: exerciseId,
    weight,
    reps,
    sortOrder: counter,
    createdAt: '2026-01-05T10:20:00.000Z',
  };
}

function exercise(id: string, categoryId: string, name: string, retired = false): ProgramExercise {
  return { id, categoryId, name, sortOrder: 0, ...(retired ? { retired } : {}) };
}

function gym(patch: Partial<GymState>): GymState {
  return {
    program: { id: 'p', title: 'Test', locked: true, updatedAt: '2026-01-01T00:00:00.000Z' },
    categories: [
      { id: 'legs', programId: 'p', name: 'Legs', sortOrder: 0 },
      { id: 'push', programId: 'p', name: 'Push', sortOrder: 1 },
    ],
    programExercises: [
      exercise('squat', 'legs', 'Squat'),
      exercise('ohp-1', 'legs', 'Overhead press'),
      exercise('ohp-2', 'push', 'overhead  Press'),
    ],
    sessions: [],
    setEntries: [],
    exerciseNotes: [],
    prefs: defaultBackupPrefs(),
    ...patch,
  };
}

describe('suggestedCategoryId', () => {
  it('starts with the first day', () => {
    expect(suggestedCategoryId(gym({}), null)).toBe('legs');
  });

  it('moves to the next day after a workout and wraps around', () => {
    const legs = gym({ sessions: [session('a', '2026-01-05')], setEntries: [set('a', 'squat', 100, 5)] });
    expect(suggestedCategoryId(legs, null)).toBe('push');
    const push = gym({ sessions: [session('a', '2026-01-05')], setEntries: [set('a', 'ohp-2', 40, 5)] });
    expect(suggestedCategoryId(push, null)).toBe('legs');
  });

  it('stays on the day being trained', () => {
    const open = session('b', '2026-01-06', true);
    const state = gym({
      sessions: [session('a', '2026-01-05'), open],
      setEntries: [set('a', 'ohp-2', 40, 5), set('b', 'ohp-2', 40, 5)],
    });
    expect(suggestedCategoryId(state, open)).toBe('push');
  });
});

describe('same lift on two days', () => {
  const state = gym({
    sessions: [session('a', '2026-01-05')],
    setEntries: [set('a', 'ohp-1', 50, 5)],
  });

  it('shares the lifetime best', () => {
    const best = bestByExercise(state.programExercises, heaviestMap(state.setEntries));
    expect(best.get('ohp-2')).toEqual({ weight: 50, reps: 5 });
    expect(best.get('squat')).toBeUndefined();
  });

  it('falls back to the other day until the slot has its own history', () => {
    expect(lastTimeForExercise(state, 'ohp-2')?.sets[0].weight).toBe(50);
    const own = gym({
      sessions: [session('a', '2026-01-05'), session('b', '2026-01-04')],
      setEntries: [set('a', 'ohp-1', 50, 5), set('b', 'ohp-2', 40, 10)],
    });
    expect(lastTimeForExercise(own, 'ohp-2')?.sets[0].weight).toBe(40);
  });
});

describe('unfinished workouts', () => {
  const open = session('a', '2026-01-05', true);
  const entries = [set('a', 'squat', 100, 5)];
  const at = (iso: string) => Date.parse(iso);

  it('ends now while training', () => {
    const now = at('2026-01-05T11:00:00.000Z');
    expect(isStaleSession(open, entries, now)).toBe(false);
    expect(sessionEndTime(open, entries, now)).toBe('2026-01-05T11:00:00.000Z');
  });

  it('ends at the last set when finished the next day', () => {
    const now = at('2026-01-06T09:00:00.000Z');
    expect(isStaleSession(open, entries, now)).toBe(true);
    const end = sessionEndTime(open, entries, now);
    expect(end).toBe('2026-01-05T10:20:00.000Z');
    expect(sessionStats(open, entries, end)).toEqual({
      sets: 1,
      exercises: 1,
      volume: 500,
      minutes: 20,
    });
  });
});

describe('lift history', () => {
  const state = gym({
    programExercises: [
      exercise('old', 'legs', 'Squat', true),
      exercise('new', 'legs', 'Squat'),
      exercise('dip', 'push', 'Dip'),
    ],
    sessions: [session('c', '2026-01-09'), session('a', '2026-01-05'), session('b', '2026-01-07')],
    setEntries: [
      set('a', 'old', 100, 5),
      set('b', 'new', 100, 4),
      set('c', 'new', 100, 6),
      set('c', 'new', 90, 10),
      set('c', 'dip', 0, 12),
      set('gone', 'new', 500, 1),
    ],
  });
  const lifts = liftHistories(state);

  it('joins retired and current slots in date order', () => {
    const squat = lifts.find((lift) => lift.name === 'Squat');
    expect(squat?.points.map((point) => point.date)).toEqual([
      '2026-01-05',
      '2026-01-07',
      '2026-01-09',
    ]);
    expect(squat?.best).toMatchObject({ weight: 100, reps: 6 });
  });

  it('counts a best only when it beats an earlier workout', () => {
    const bests = newBestsBySession(lifts);
    expect(bests.has('a')).toBe(false);
    expect(bests.has('b')).toBe(false);
    expect(bests.get('c')?.map((best) => best.name)).toEqual(['Squat']);
  });

  it('estimates a one-rep max', () => {
    expect(estimatedMax({ weight: 100, reps: 1 })).toBe(100);
    expect(estimatedMax({ weight: 90, reps: 10 })).toBeCloseTo(120);
  });
});
