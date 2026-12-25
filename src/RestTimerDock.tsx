import { useEffect, useState } from 'react';
import {
  formatRestClock,
  formatRestPresetLabel,
  REST_PRESETS,
  restSecondsLeft,
  type RestPreset,
} from './restTimer';
import type { RestTimerDraft } from './types';

export function RestTimerDock({
  timer,
  activePreset,
  onPreset,
  onExtend30,
  onDismiss,
}: {
  timer: RestTimerDraft;
  activePreset: RestPreset;
  onPreset: (seconds: RestPreset) => void;
  onExtend30: () => void;
  onDismiss: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timer.endsAtMs]);

  const left = restSecondsLeft(timer.endsAtMs, now);
  const done = left === 0;

  return (
    <section className={done ? 'rest-dock done' : 'rest-dock'} aria-label="Rest timer">
      <div className="rest-row">
        <button
          type="button"
          className="rest-main"
          aria-expanded={choosing}
          aria-label={`Rest, ${formatRestClock(left)} left. Change rest length`}
          onClick={() => setChoosing((open) => !open)}
        >
          <span className="rest-clock">{done ? 'Go' : formatRestClock(left)}</span>
          <span className="rest-meta">
            <span className="rest-title">{done ? 'Rest is over' : 'Resting'}</span>
            <span className="rest-sub">
              {timer.exerciseName}, set {timer.setNumber} done
            </span>
          </span>
        </button>
        <button type="button" className="btn ghost" onClick={onExtend30}>
          +30s
        </button>
        <button type="button" className="btn ghost" onClick={onDismiss}>
          {done ? 'Close' : 'Skip'}
        </button>
      </div>
      {choosing && (
        <div className="segmented" role="group" aria-label="Rest length">
          {REST_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={preset === activePreset}
              onClick={() => {
                onPreset(preset);
                setChoosing(false);
              }}
            >
              {formatRestPresetLabel(preset)}
            </button>
          ))}
        </div>
      )}
      <span className="visually-hidden" role="status">
        {done ? 'Rest is over' : ''}
      </span>
    </section>
  );
}
