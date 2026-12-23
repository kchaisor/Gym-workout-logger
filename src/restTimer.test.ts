import { describe, expect, it } from 'vitest';
import {
  adjustRest,
  DEFAULT_REST_PREFS,
  formatRestClock,
  isRestPrefs,
  isRestStale,
  isRestTimer,
  REST_PRESETS,
  restAfterSet,
  restProgress,
  restSecondsLeft,
  startRest,
} from './restTimer';

const T0 = 1_000_000;

describe('rest timer', () => {
  it('offers the four presets, and the default is one of them', () => {
    expect(REST_PRESETS).toEqual([60, 90, 120, 180]);
    expect(REST_PRESETS).toContain(DEFAULT_REST_PREFS.seconds);
  });

  it.each(REST_PRESETS)('counts down from %i seconds', (seconds) => {
    const timer = startRest('Squat', seconds, T0);
    expect(restSecondsLeft(timer, T0)).toBe(seconds);
    expect(restSecondsLeft(timer, T0 + 10_000)).toBe(seconds - 10);
    expect(restSecondsLeft(timer, T0 + 999_000)).toBe(0);
  });

  it('starts by itself after a set, or only offers when that is switched off', () => {
    expect(restAfterSet('Squat', { auto: true, seconds: 90 }, T0).endsAtMs).toBe(T0 + 90_000);
    const offer = restAfterSet('Squat', { auto: false, seconds: 90 }, T0);
    expect(offer).toEqual({ exercise: 'Squat', totalSeconds: 90, endsAtMs: null });
    expect(restSecondsLeft(offer, T0 + 60_000)).toBe(90);
    expect(isRestStale(offer, T0 + 999_000)).toBe(false);
  });

  it('adds and removes 15 seconds from what is left', () => {
    const timer = startRest('Squat', 60, T0);
    const now = T0 + 20_000;
    expect(restSecondsLeft(adjustRest(timer, 15, now)!, now)).toBe(55);
    expect(restSecondsLeft(adjustRest(timer, -15, now)!, now)).toBe(25);
    expect(adjustRest(timer, -15, T0 + 50_000)).toBeNull();
  });

  it('shrinks the bar from full to empty, and never past either end', () => {
    const timer = startRest('Squat', 60, T0);
    expect(restProgress(timer, T0)).toBe(1);
    expect(restProgress(timer, T0 + 30_000)).toBe(0.5);
    expect(restProgress(timer, T0 + 90_000)).toBe(0);
    expect(restProgress(adjustRest(timer, 15, T0)!, T0)).toBe(1);
  });

  it('clears itself a minute after finishing', () => {
    const timer = startRest('Squat', 60, T0);
    expect(isRestStale(timer, T0 + 119_000)).toBe(false);
    expect(isRestStale(timer, T0 + 121_000)).toBe(true);
  });

  it('formats the clock', () => {
    expect(formatRestClock(180)).toBe('3:00');
    expect(formatRestClock(65)).toBe('1:05');
    expect(formatRestClock(0)).toBe('0:00');
  });

  it('ignores stored values that no longer fit', () => {
    expect(isRestPrefs({ auto: true, seconds: 300 })).toBe(false);
    expect(isRestPrefs(DEFAULT_REST_PREFS)).toBe(true);
    expect(isRestTimer(startRest('Squat', 60, T0))).toBe(true);
    expect(isRestTimer({ endsAtMs: T0 })).toBe(false);
  });
});
