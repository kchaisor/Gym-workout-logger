export const REST_PRESETS = [60, 90, 120, 180] as const;
export const REST_NUDGE_SECONDS = 15;

export type RestPrefs = {
  /** Start counting as soon as a set is logged; otherwise the bar only offers to. */
  auto: boolean;
  seconds: number;
};

export const DEFAULT_REST_PREFS: RestPrefs = { auto: true, seconds: 180 };

export type RestTimer = {
  exercise: string;
  /** What a full progress bar stands for. */
  totalSeconds: number;
  /** Null while the bar is only offering a rest. */
  endsAtMs: number | null;
};

/** How long "Rest done" stays up before the bar clears itself. */
const DONE_VISIBLE_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isRestPrefs(value: unknown): value is RestPrefs {
  return (
    isRecord(value) &&
    typeof value.auto === 'boolean' &&
    REST_PRESETS.some((preset) => preset === value.seconds)
  );
}

export function isRestTimer(value: unknown): value is RestTimer | null {
  if (value === null) return true;
  return (
    isRecord(value) &&
    typeof value.exercise === 'string' &&
    typeof value.totalSeconds === 'number' &&
    (value.endsAtMs === null || typeof value.endsAtMs === 'number')
  );
}

export function startRest(exercise: string, seconds: number, nowMs = Date.now()): RestTimer {
  return { exercise, totalSeconds: seconds, endsAtMs: nowMs + seconds * 1000 };
}

/** What logging a set does to the bar: a running countdown, or an offer of one. */
export function restAfterSet(exercise: string, prefs: RestPrefs, nowMs = Date.now()): RestTimer {
  const timer = startRest(exercise, prefs.seconds, nowMs);
  return prefs.auto ? timer : { ...timer, endsAtMs: null };
}

export function restSecondsLeft(timer: RestTimer, nowMs = Date.now()): number {
  if (timer.endsAtMs === null) return timer.totalSeconds;
  return Math.max(0, Math.ceil((timer.endsAtMs - nowMs) / 1000));
}

/** Adds or removes time from what is left. Taking away more than is left ends the rest. */
export function adjustRest(timer: RestTimer, delta: number, nowMs = Date.now()): RestTimer | null {
  const left = restSecondsLeft(timer, nowMs) + delta;
  if (left <= 0) return null;
  return {
    ...timer,
    totalSeconds: Math.max(timer.totalSeconds + delta, left),
    endsAtMs: nowMs + left * 1000,
  };
}

/** 1 when full, 0 when done. */
export function restProgress(timer: RestTimer, nowMs = Date.now()): number {
  if (timer.endsAtMs === null) return 1;
  const left = (timer.endsAtMs - nowMs) / 1000 / timer.totalSeconds;
  return Math.min(1, Math.max(0, left));
}

export function isRestStale(timer: RestTimer, nowMs = Date.now()): boolean {
  return timer.endsAtMs !== null && nowMs - timer.endsAtMs > DONE_VISIBLE_MS;
}

export function formatRestClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
