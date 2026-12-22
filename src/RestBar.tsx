import { useEffect, useState } from 'react';
import {
  adjustRest,
  formatRestClock,
  isRestStale,
  REST_NUDGE_SECONDS,
  REST_PRESETS,
  restProgress,
  restSecondsLeft,
  startRest,
  type RestTimer,
} from './restTimer';

/** Sits above the tabs and never blocks the screen behind it. */
export function RestBar({
  timer,
  preset,
  onChange,
  onPreset,
}: {
  timer: RestTimer;
  preset: number;
  onChange: (timer: RestTimer | null) => void;
  /** Picking a preset also makes it the default for the next set. */
  onPreset: (seconds: number) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const stale = isRestStale(timer, now);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (stale) onChange(null);
  }, [stale, onChange]);

  const offered = timer.endsAtMs === null;
  const left = restSecondsLeft(timer, now);
  const done = left === 0;

  return (
    <section className={done ? 'rest-bar done' : 'rest-bar'} aria-label="Rest timer">
      <div className="rest-track">
        <div className="rest-fill" style={{ transform: `scaleX(${restProgress(timer, now)})` }} />
      </div>
      <div className="row">
        <div className="rest-now">
          <span className="rest-clock" role="timer">
            {formatRestClock(left)}
          </span>
          <span className="rest-label" role="status">
            {done ? 'Rest done' : offered ? 'Rest?' : 'Resting'}
            <small>{timer.exercise}</small>
          </span>
        </div>
        {offered ? (
          <button
            type="button"
            className="btn primary"
            onClick={() => onChange(startRest(timer.exercise, timer.totalSeconds))}
          >
            Start
          </button>
        ) : (
          !done && (
            <>
              <button
                type="button"
                className="btn"
                aria-label={`Take ${REST_NUDGE_SECONDS} seconds off`}
                onClick={() => onChange(adjustRest(timer, -REST_NUDGE_SECONDS))}
              >
                −{REST_NUDGE_SECONDS}s
              </button>
              <button
                type="button"
                className="btn"
                aria-label={`Add ${REST_NUDGE_SECONDS} seconds`}
                onClick={() => onChange(adjustRest(timer, REST_NUDGE_SECONDS))}
              >
                +{REST_NUDGE_SECONDS}s
              </button>
            </>
          )
        )}
        <button type="button" className="btn" onClick={() => onChange(null)}>
          {done ? 'Close' : 'Skip'}
        </button>
      </div>
      <div className="segments" role="group" aria-label="Rest length">
        {REST_PRESETS.map((seconds) => (
          <button
            key={seconds}
            type="button"
            className={seconds === preset ? 'segment on' : 'segment'}
            aria-pressed={seconds === preset}
            onClick={() => {
              onPreset(seconds);
              onChange(startRest(timer.exercise, seconds));
            }}
          >
            {seconds}s
          </button>
        ))}
      </div>
    </section>
  );
}
