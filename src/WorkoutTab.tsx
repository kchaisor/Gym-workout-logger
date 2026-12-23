import { useEffect } from 'react';
import { api, type TemplateView } from './api';
import { formatPastDate } from './dates';
import { plural } from './format';
import { LiveWorkout } from './LiveWorkout';
import { LoadState } from './LoadState';
import { useUndo } from './UndoProvider';
import { useAction } from './useAction';
import { useResource } from './useResource';

/** How far back to look for a workout that was never finished. */
const RECENT = 50;

async function loadStart() {
  const [templates, { workouts }] = await Promise.all([api.templates(), api.workouts(RECENT)]);
  return { templates, open: workouts.filter((workout) => !workout.completed_at) };
}

export function WorkoutTab({
  workoutId,
  onOpen,
  onStart,
  onLogged,
  onClosed,
  onProgram,
  onSettings,
}: {
  /** Undefined means whichever workout is still open; null means the start screen. */
  workoutId: string | null | undefined;
  onOpen: (id: string) => void;
  onStart: (template: TemplateView | null) => Promise<void>;
  onLogged: (exercise: string) => void;
  onClosed: () => void;
  onProgram: () => void;
  onSettings: () => void;
}) {
  const { version } = useUndo();
  const start = useResource(loadStart, version);
  const starting = useAction();

  // Settled once, so reloading the list never swaps the workout on screen for another.
  const resumeId = workoutId === undefined ? start.data?.open[0]?.id : undefined;
  useEffect(() => {
    if (resumeId) onOpen(resumeId);
  }, [resumeId, onOpen]);

  if (workoutId) {
    return (
      <LiveWorkout
        key={workoutId}
        id={workoutId}
        onLogged={onLogged}
        onClosed={() => {
          onClosed();
          void start.reload();
        }}
      />
    );
  }
  if (!start.data || resumeId) return <LoadState resource={start} />;
  const { templates, open } = start.data;

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Start a workout</h1>
      </header>
      <LoadState resource={start} />
      {starting.error && (
        <p className="form-error" role="alert">
          {starting.error}
        </p>
      )}

      <div className="stack">
        {open.map((workout) => (
          <button
            key={workout.id}
            type="button"
            className="card start-card resume"
            onClick={() => onOpen(workout.id)}
          >
            <span>
              <h3>Resume {workout.name}</h3>
              <small>
                {formatPastDate(workout.workout_date)} · {plural(workout.totals.set_count, 'set')}
              </small>
            </span>
            <span aria-hidden>›</span>
          </button>
        ))}
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            className="card start-card"
            disabled={starting.busy}
            onClick={() => void starting.run(() => onStart(template))}
          >
            <span>
              <h3>{template.name}</h3>
              <small>
                {template.exercises.map((item) => item.exercise_name).join(', ') || 'No exercises'}
              </small>
            </span>
            <span className="start-word">Start</span>
          </button>
        ))}
      </div>
      {templates.length === 0 && (
        <div className="notice">
          <p>No training days yet. Bring your history over from the old app, or set up a day.</p>
          <div className="row">
            <button type="button" className="btn" onClick={onSettings}>
              Import history
            </button>
            <button type="button" className="btn" onClick={onProgram}>
              Set up a day
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        className="btn tall wide"
        disabled={starting.busy}
        onClick={() => void starting.run(() => onStart(null))}
      >
        Start blank workout
      </button>
    </section>
  );
}
