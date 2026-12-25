import { useEffect } from 'react';
import type { RestTimerDraft } from './types';

/** How long the finished timer stays on screen before it clears itself. */
const CLEAR_AFTER_MS = 2 * 60 * 1000;
/** Coming back to the app long after rest ended should not beep. */
const LATE_BEEP_MS = 3000;

let audio: AudioContext | null = null;

/** iOS only lets a page make sound after a tap, so call this from a tap handler. */
export function primeRestSound(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  } catch {
    audio = null;
  }
}

function beep(): void {
  if (!audio || audio.state !== 'running') return;
  for (const [offset, frequency] of [[0, 740], [0.22, 988]] as const) {
    const start = audio.currentTime + offset;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.4, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.21);
  }
}

/** Keep the screen on during rest, signal the end, then clear the timer. */
export function useRestAlert(
  timer: RestTimerDraft | null,
  enabled: boolean,
  onExpire: () => void,
): void {
  const endsAtMs = timer?.endsAtMs ?? null;

  useEffect(() => {
    if (endsAtMs === null) return;
    const id = window.setTimeout(onExpire, Math.max(0, endsAtMs + CLEAR_AFTER_MS - Date.now()));
    return () => window.clearTimeout(id);
  }, [endsAtMs, onExpire]);

  useEffect(() => {
    if (endsAtMs === null || !enabled || endsAtMs <= Date.now()) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;

    async function holdScreen() {
      if (over || document.visibilityState !== 'visible') return;
      try {
        const next = await navigator.wakeLock?.request('screen');
        if (over) void next?.release();
        else lock = next ?? null;
      } catch {
        // Low Power Mode or an older iOS: the screen just sleeps as usual.
      }
    }
    function letScreenSleep() {
      over = true;
      void lock?.release().catch(() => undefined);
      lock = null;
    }

    void holdScreen();
    document.addEventListener('visibilitychange', holdScreen);
    const id = window.setTimeout(() => {
      if (Date.now() - endsAtMs < LATE_BEEP_MS) {
        beep();
        navigator.vibrate?.([200, 100, 200]);
      }
      letScreenSleep();
    }, endsAtMs - Date.now());

    return () => {
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', holdScreen);
      letScreenSleep();
    };
  }, [endsAtMs, enabled]);
}
