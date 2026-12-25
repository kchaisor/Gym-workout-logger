import { todayLocalDateKey } from './dates';
import { isHeavier } from './heaviest';
import { lastSessionSets, type LastSessionSnapshot } from './lastSession';
import type { Category, GymState, HeaviestSet, ProgramExercise, Session, SetEntry } from './types';

/** An open workout with no activity for this long was probably never finished. */
const STALE_AFTER_MS = 3 * 60 * 60 * 1000;

export function liftKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function compareSessions(a: Session, b: Session): number {
  return a.date.localeCompare(b.date) || a.startedAt.localeCompare(b.startedAt);
}

export function inLogOrder(a: SetEntry, b: SetEntry): number {
  return a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
}

/** Every program slot that holds the same lift, matched by name. */
function slotsForSameLift(exercises: ProgramExercise[], exerciseId: string): string[] {
  const own = exercises.find((ex) => ex.id === exerciseId);
  if (!own) return [exerciseId];
  const key = liftKey(own.name);
  return exercises.filter((ex) => liftKey(ex.name) === key).map((ex) => ex.id);
}

/** Lifetime best per program slot. The same lift on two days shares one best. */
export function bestByExercise(
  exercises: ProgramExercise[],
  heaviest: Map<string, HeaviestSet>,
): Map<string, HeaviestSet> {
  const byLift = new Map<string, HeaviestSet>();
  for (const ex of exercises) {
    const own = heaviest.get(ex.id);
    if (!own) continue;
    const key = liftKey(ex.name);
    if (isHeavier(own, byLift.get(key))) byLift.set(key, own);
  }
  const result = new Map(heaviest);
  for (const ex of exercises) {
    const best = byLift.get(liftKey(ex.name));
    if (best) result.set(ex.id, best);
  }
  return result;
}

/**
 * Last time this slot was trained. A slot with no history of its own (new or
 * swapped in) falls back to the same lift elsewhere in the program.
 */
export function lastTimeForExercise(
  state: GymState,
  exerciseId: string,
  excludeSessionId?: string | null,
): LastSessionSnapshot | null {
  const find = (id: string) =>
    lastSessionSets(id, state.sessions, state.setEntries, excludeSessionId);
  const own = find(exerciseId);
  if (own) return own;
  let latest: LastSessionSnapshot | null = null;
  for (const id of slotsForSameLift(state.programExercises, exerciseId)) {
    const snapshot = id === exerciseId ? null : find(id);
    if (snapshot && (!latest || snapshot.date > latest.date)) latest = snapshot;
  }
  return latest;
}

function orderedCategories(state: GymState): Category[] {
  return [...state.categories].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** The program day most of a workout's sets belong to. */
export function sessionCategoryId(state: GymState, sessionId: string): string | null {
  const categoryOf = new Map(state.programExercises.map((ex) => [ex.id, ex.categoryId]));
  const counts = new Map<string, number>();
  for (const set of state.setEntries) {
    if (set.sessionId !== sessionId) continue;
    const category = categoryOf.get(set.programExerciseId);
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  let top: string | null = null;
  for (const [id, count] of counts) {
    if (!top || count > (counts.get(top) ?? 0)) top = id;
  }
  return top;
}

/** The day in progress, or else the one after the last day trained. */
export function suggestedCategoryId(state: GymState, openSession: Session | null): string | null {
  const categories = orderedCategories(state);
  if (categories.length === 0) return null;
  const exists = (id: string | null) => categories.some((cat) => cat.id === id);

  if (openSession) {
    const current = sessionCategoryId(state, openSession.id);
    if (exists(current)) return current;
  }
  const past = state.sessions
    .filter((session) => session.id !== openSession?.id)
    .sort((a, b) => compareSessions(b, a));
  for (const session of past) {
    const id = sessionCategoryId(state, session.id);
    if (!exists(id)) continue;
    const index = categories.findIndex((cat) => cat.id === id);
    return categories[(index + 1) % categories.length].id;
  }
  return categories[0].id;
}

function lastActivityAt(session: Session, setEntries: SetEntry[]): string {
  let latest = session.startedAt;
  for (const set of setEntries) {
    if (set.sessionId === session.id && set.createdAt > latest) latest = set.createdAt;
  }
  return latest;
}

export function isStaleSession(
  session: Session,
  setEntries: SetEntry[],
  nowMs = Date.now(),
): boolean {
  return nowMs - Date.parse(lastActivityAt(session, setEntries)) > STALE_AFTER_MS;
}

/** A workout finished long after its last set ended when that set was logged. */
export function sessionEndTime(
  session: Session,
  setEntries: SetEntry[],
  nowMs = Date.now(),
): string {
  return isStaleSession(session, setEntries, nowMs)
    ? lastActivityAt(session, setEntries)
    : new Date(nowMs).toISOString();
}

export type SessionStats = {
  sets: number;
  exercises: number;
  /** Total weight moved, in kg. */
  volume: number;
  minutes: number | null;
};

export function sessionStats(
  session: Session,
  setEntries: SetEntry[],
  endIso = session.endedAt,
): SessionStats {
  const sets = setEntries.filter((set) => set.sessionId === session.id);
  const elapsed = endIso ? Date.parse(endIso) - Date.parse(session.startedAt) : NaN;
  return {
    sets: sets.length,
    exercises: new Set(sets.map((set) => set.programExerciseId)).size,
    volume: sets.reduce((sum, set) => sum + set.weight * set.reps, 0),
    minutes: Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed / 60_000) : null,
  };
}

export type LiftPoint = { sessionId: string; date: string; top: HeaviestSet; sets: SetEntry[] };
export type LiftHistory = {
  key: string;
  name: string;
  best: HeaviestSet;
  /** One point per workout, oldest first. */
  points: LiftPoint[];
};

/** Every lift with logged sets, most recently trained first. */
export function liftHistories(state: GymState): LiftHistory[] {
  const nameOf = new Map(state.programExercises.map((ex) => [ex.id, ex.name]));
  const sessionOf = new Map(state.sessions.map((session) => [session.id, session]));
  const lifts = new Map<string, { name: string; bySession: Map<string, SetEntry[]> }>();

  for (const set of state.setEntries) {
    const name = nameOf.get(set.programExerciseId);
    if (!name || !sessionOf.has(set.sessionId)) continue;
    const key = liftKey(name);
    const lift = lifts.get(key) ?? { name, bySession: new Map<string, SetEntry[]>() };
    lift.bySession.set(set.sessionId, [...(lift.bySession.get(set.sessionId) ?? []), set]);
    lifts.set(key, lift);
  }

  const topOf = (sets: HeaviestSet[]) =>
    sets.reduce((best, set) => (isHeavier(set, best) ? set : best));

  return [...lifts]
    .map(([key, { name, bySession }]) => {
      const points = [...bySession]
        .map(([id, sets]) => ({ session: sessionOf.get(id)!, sets: sets.sort(inLogOrder) }))
        .sort((a, b) => compareSessions(a.session, b.session))
        .map(({ session, sets }) => ({
          sessionId: session.id,
          date: session.date,
          top: topOf(sets),
          sets,
        }));
      return { key, name, points, best: topOf(points.map((point) => point.top)) };
    })
    .sort(
      (a, b) =>
        b.points[b.points.length - 1].date.localeCompare(a.points[a.points.length - 1].date) ||
        a.name.localeCompare(b.name),
    );
}

export type NewBest = { name: string; best: HeaviestSet; previous: HeaviestSet };

/** Personal bests per workout. A first-ever session of a lift is not a best. */
export function newBestsBySession(lifts: LiftHistory[]): Map<string, NewBest[]> {
  const result = new Map<string, NewBest[]>();
  for (const { name, points } of lifts) {
    let previous: HeaviestSet | null = null;
    for (const { sessionId, top } of points) {
      if (previous && isHeavier(top, previous)) {
        result.set(sessionId, [...(result.get(sessionId) ?? []), { name, best: top, previous }]);
      }
      if (isHeavier(top, previous)) previous = top;
    }
  }
  return result;
}

/** Estimated one-rep max (Epley). */
export function estimatedMax({ weight, reps }: HeaviestSet): number {
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

export function formatVolume(kg: number): string {
  return `${Math.round(kg).toLocaleString('en-US')} kg`;
}

export function isToday(dateKey: string): boolean {
  return dateKey === todayLocalDateKey();
}
