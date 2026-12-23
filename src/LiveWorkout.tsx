import { useState } from 'react';
import { api, ApiError, type CompletionResult } from './api';
import { formatDateKey, minutesUnderWay } from './dates';
import { ExerciseCard } from './ExerciseCard';
import { ExercisePicker } from './ExercisePicker';
import { formatNumber, plural, volumeOf } from './format';
import { LoadState } from './LoadState';
import { SummarySheet } from './SummarySheet';
import { useUndo } from './UndoProvider';
import { useAction } from './useAction';
import { usePhoneState } from './usePhoneState';
import { useResource } from './useResource';
import { currentExerciseKey, planExercises, withSet } from './workoutPlan';

/** Exercises picked but not logged yet, which the server does not know about. */
type Added = { workoutId: string; names: string[] };

function isAdded(value: unknown): value is Added {
  const added = value as Partial<Added> | null;
  return (
    typeof added?.workoutId === 'string' &&
    Array.isArray(added.names) &&
    added.names.every((name) => typeof name === 'string')
  );
}

async function loadWorkout(id: string) {
  const workout = await api.workout(id);
  const template = workout.template_id ? await api.template(workout.template_id) : null;
  return { workout, template };
}

/** The workout under way. Mount with `key={id}`. */
export function LiveWorkout({
  id,
  onLogged,
  onClosed,
}: {
  id: string;
  onLogged: (exercise: string) => void;
  /** The workout is finished or discarded. */
  onClosed: () => void;
}) {
  const { version, remove } = useUndo();
  const live = useResource(() => loadWorkout(id), version);
  const [stored, setStored] = usePhoneState<Added>('gym.added', { workoutId: id, names: [] }, isAdded);
  const added = stored.workoutId === id ? stored.names : [];
  /** Undefined until a card is tapped; null when all are closed. */
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [completion, setCompletion] = useState<CompletionResult | null>(null);
  const dating = useAction();
  const closing = useAction();

  if (completion) {
    return <SummarySheet completion={completion} onClose={onClosed} />;
  }
  if (!live.data) return <LoadState resource={live} />;

  const { workout, template } = live.data;
  if (workout.completed_at) {
    return (
      <div className="notice">
        <p>{workout.name} is finished. You will find it under Progress.</p>
        <button type="button" className="btn primary" onClick={onClosed}>
          Start another
        </button>
      </div>
    );
  }

  const plan = planExercises(template, workout.sets, added);
  const expanded = openKey === undefined ? currentExerciseKey(plan) : openKey;
  const minutes = minutesUnderWay(workout.started_at);

  function showSet(set: (typeof workout.sets)[number]) {
    live.setData((data) => ({
      ...data,
      workout: { ...data.workout, sets: withSet(data.workout.sets, set) },
    }));
    void live.reload();
  }

  function setDate(date: string) {
    if (!date || date === workout.workout_date) return;
    void dating.run(async () => {
      const saved = await api.setWorkoutDate(id, date);
      live.setData((data) => ({ ...data, workout: saved }));
    });
  }

  return (
    <section className="screen">
      <header className="screen-head">
        <div>
          <h1>{workout.name}</h1>
          <p className="hint">
            {plural(workout.sets.length, 'set')} · {formatNumber(volumeOf(workout.sets))} kg
            {minutes === null ? '' : ` · ${minutes} min`}
          </p>
        </div>
        <label className="date-pill">
          {formatDateKey(workout.workout_date)}
          <input
            type="date"
            aria-label="Workout date"
            value={workout.workout_date}
            disabled={dating.busy}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      </header>
      {dating.error && <p className="form-error">{dating.error}</p>}
      <LoadState resource={live} />
      {workout.notes && <p className="cue">{workout.notes}</p>}

      <div className="stack">
        {plan.map((exercise) => (
          <ExerciseCard
            key={exercise.key}
            exercise={exercise}
            workoutId={id}
            expanded={exercise.key === expanded}
            onToggle={() => setOpenKey(exercise.key === expanded ? null : exercise.key)}
            onExpand={() => setOpenKey(exercise.key)}
            onLog={async (values) => {
              try {
                const set = await api.addSet(id, { exercise_name: exercise.name, ...values });
                setOpenKey(exercise.key);
                showSet(set);
                onLogged(exercise.name);
              } catch (error) {
                void live.reload();
                if (error instanceof ApiError && error.status === 0) {
                  throw new Error(
                    'No answer from the server, so this set may not be saved. Check the list above before logging it again.',
                    { cause: error },
                  );
                }
                throw error;
              }
            }}
            onUpdated={showSet}
            onRemove={
              exercise.sets.length === 0 && added.includes(exercise.name)
                ? () =>
                    setStored({
                      workoutId: id,
                      names: added.filter((name) => name !== exercise.name),
                    })
                : undefined
            }
          />
        ))}
        {plan.length === 0 && <p className="empty">Add your first exercise to start logging.</p>}
      </div>

      <button type="button" className="btn tall wide" onClick={() => setPicking(true)}>
        + Add exercise
      </button>
      {workout.sets.length > 0 ? (
        <button
          type="button"
          className="btn primary tall wide"
          disabled={closing.busy}
          onClick={() =>
            void closing.run(async () => setCompletion(await api.completeWorkout(id)))
          }
        >
          {closing.busy ? 'Finishing…' : 'Finish workout'}
        </button>
      ) : (
        <button
          type="button"
          className="btn danger tall wide"
          disabled={closing.busy}
          onClick={() =>
            void closing.run(async () => {
              const gone = await remove({
                message: `${workout.name} discarded`,
                remove: () => api.deleteWorkout(id),
                restore: () => api.restoreWorkout(id),
              });
              if (gone) onClosed();
            })
          }
        >
          Discard empty workout
        </button>
      )}
      {closing.error && (
        <p className="form-error" role="alert">
          {closing.error}
        </p>
      )}

      {picking && (
        <ExercisePicker
          exclude={plan.map((item) => item.name)}
          onClose={() => setPicking(false)}
          onPick={(name) => {
            const names = [...added, name];
            setStored({ workoutId: id, names });
            setOpenKey(planExercises(null, [], [name])[0].key);
            setPicking(false);
          }}
        />
      )}
    </section>
  );
}
