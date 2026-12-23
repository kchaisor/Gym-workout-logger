import { useState } from 'react';
import {
  api,
  type ExerciseRecords,
  type RecordMark,
  type SetRow,
  type WorkoutListItem,
} from './api';
import { formatPastDate } from './dates';
import { formatNumber, formatSet, formatSetsShort, plural, topSet, volumeOf } from './format';
import { LoadState } from './LoadState';
import { SwipeRow } from './SwipeRow';
import { useUndo } from './UndoProvider';
import { useResource } from './useResource';
import { planExercises } from './workoutPlan';

const PAGE = 20;
const HISTORY_SESSIONS = 50;

type View = 'workouts' | 'records';

export function ProgressTab({
  onResume,
  onDeleted,
}: {
  onResume: (id: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [view, setView] = useState<View>('workouts');
  const [exercise, setExercise] = useState<string | null>(null);

  if (exercise) return <ExerciseDetail name={exercise} onBack={() => setExercise(null)} />;
  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Progress</h1>
      </header>
      <div className="segments" role="group" aria-label="Show">
        {(['workouts', 'records'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={item === view ? 'segment on' : 'segment'}
            aria-pressed={item === view}
            onClick={() => setView(item)}
          >
            {item === 'workouts' ? 'Workouts' : 'Personal records'}
          </button>
        ))}
      </div>
      {view === 'workouts' ? (
        <WorkoutList onResume={onResume} onDeleted={onDeleted} />
      ) : (
        <RecordList onPick={setExercise} />
      )}
    </section>
  );
}

function WorkoutList({
  onResume,
  onDeleted,
}: {
  onResume: (id: string) => void;
  onDeleted: (id: string) => void;
}) {
  const { version, remove } = useUndo();
  const [count, setCount] = useState(PAGE);
  const list = useResource(() => api.workouts(count), `${version}:${count}`);
  const [openId, setOpenId] = useState<string | null>(null);

  async function deleteWorkout(workout: WorkoutListItem): Promise<boolean> {
    const gone = await remove({
      message: `${workout.name} deleted`,
      remove: () => api.deleteWorkout(workout.id),
      restore: () => api.restoreWorkout(workout.id),
    });
    if (gone) onDeleted(workout.id);
    return gone;
  }

  return (
    <>
      <LoadState resource={list} />
      {list.data?.workouts.length === 0 && (
        <p className="empty">No workouts yet. Finished ones show up here.</p>
      )}
      <div className="stack">
        {list.data?.workouts.map((workout) => {
          const open = workout.id === openId;
          return (
            <article key={workout.id} className="card history">
              <SwipeRow label={workout.name} onDelete={() => deleteWorkout(workout)}>
                <button
                  type="button"
                  className="history-head"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : workout.id)}
                >
                  <span>
                    <h3>{workout.name}</h3>
                    <small>
                      {formatPastDate(workout.workout_date)} ·{' '}
                      {plural(workout.totals.set_count, 'set')} ·{' '}
                      {formatNumber(workout.totals.total_volume_kg)} kg
                    </small>
                  </span>
                  {workout.completed_at ? (
                    <span className="chevron" aria-hidden>
                      {open ? '⌃' : '⌄'}
                    </span>
                  ) : (
                    <span className="badge wait">In progress</span>
                  )}
                </button>
              </SwipeRow>
              {open && (
                <WorkoutDetail
                  id={workout.id}
                  onResume={workout.completed_at ? undefined : () => onResume(workout.id)}
                  onDelete={() => deleteWorkout(workout)}
                />
              )}
            </article>
          );
        })}
      </div>
      {list.data && list.data.total > list.data.workouts.length && (
        <button
          type="button"
          className="btn tall wide"
          onClick={() => setCount((current) => current + PAGE)}
        >
          Show more
        </button>
      )}
    </>
  );
}

function SetLines({ sets }: { sets: SetRow[] }) {
  return (
    <ol className="set-lines">
      {sets.map((set) => (
        <li key={set.id}>
          {formatSet(set)}
          {set.rpe !== null && <small> RPE {set.rpe}</small>}
          {set.notes && <small> {set.notes}</small>}
        </li>
      ))}
    </ol>
  );
}

function WorkoutDetail({
  id,
  onResume,
  onDelete,
}: {
  id: string;
  onResume?: () => void;
  onDelete: () => Promise<boolean>;
}) {
  const detail = useResource(() => api.workout(id));
  return (
    <div className="history-body">
      <LoadState resource={detail} />
      {detail.data?.notes && <p className="cue">{detail.data.notes}</p>}
      {planExercises(null, detail.data?.sets ?? [], []).map((exercise) => (
        <div key={exercise.key}>
          <h4>{exercise.name}</h4>
          <SetLines sets={exercise.sets} />
        </div>
      ))}
      {detail.data?.sets.length === 0 && <p className="hint">No sets logged.</p>}
      <div className="row">
        {onResume && (
          <button type="button" className="btn primary" onClick={onResume}>
            Resume
          </button>
        )}
        <button type="button" className="btn danger" onClick={() => void onDelete()}>
          Delete workout
        </button>
      </div>
    </div>
  );
}

function Mark({ label, mark, showSet }: { label: string; mark: RecordMark; showSet?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {formatNumber(mark.value)} <small>kg</small>
      </dd>
      <small>{showSet ? formatSetsShort([mark]) : `× ${mark.reps}`}</small>
    </div>
  );
}

function RecordStats({ records }: { records: ExerciseRecords }) {
  return (
    <dl className="stats">
      <Mark label="Heaviest" mark={records.best_weight} />
      <Mark label="Est. 1RM" mark={records.best_estimated_1rm} showSet />
      <Mark label="Best set" mark={records.best_set_volume} showSet />
    </dl>
  );
}

function RecordList({ onPick }: { onPick: (name: string) => void }) {
  const { version } = useUndo();
  const records = useResource(api.records, version);
  return (
    <>
      <LoadState resource={records} />
      {records.data?.length === 0 && <p className="empty">Log a set to set your first record.</p>}
      <div className="stack">
        {records.data?.map((item) => (
          <button
            key={item.exercise_key}
            type="button"
            className="card record-card"
            onClick={() => onPick(item.exercise_name)}
          >
            <span className="row">
              <h3>{item.exercise_name}</h3>
              <span aria-hidden>›</span>
            </span>
            <RecordStats records={item} />
          </button>
        ))}
      </div>
    </>
  );
}

function ExerciseDetail({ name, onBack }: { name: string; onBack: () => void }) {
  const { version } = useUndo();
  const history = useResource(() => api.exerciseHistory(name, HISTORY_SESSIONS), version);
  return (
    <section className="screen">
      <header className="screen-head">
        <h1>{name}</h1>
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
      </header>
      <LoadState resource={history} />
      {history.data?.records && <RecordStats records={history.data.records} />}
      <div className="stack">
        {history.data?.sessions.map((session) => {
          const top = topSet(session.sets);
          return (
            <article key={session.workout_id} className="card session">
              <div className="row">
                <h3>{formatPastDate(session.workout_date)}</h3>
                <small>{session.workout_name}</small>
              </div>
              <p>
                {top && <strong>Top set {formatSet(top)}</strong>}
                <small>{formatNumber(volumeOf(session.sets))} kg volume</small>
              </p>
              <small>{formatSetsShort(session.sets)}</small>
            </article>
          );
        })}
      </div>
      {history.data?.sessions.length === HISTORY_SESSIONS && (
        <p className="hint">Showing the last {HISTORY_SESSIONS} sessions.</p>
      )}
    </section>
  );
}
