import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatDateKey, formatDateKeyLong } from './dates';
import { noteText } from './exerciseNotes';
import { BackIcon, ChevronIcon } from './icons';
import { formatSet } from './ids';
import { LineChart } from './LineChart';
import { LoggedSet } from './LoggedSet';
import { formatLastSetsCompact } from './progression';
import { formatMinutes, SessionSummary, StatRow } from './SessionSummary';
import { useGym } from './store';
import { useSetDeletion } from './UndoToast';
import {
  compareSessions,
  estimatedMax,
  formatVolume,
  inLogOrder,
  liftHistories,
  newBestsBySession,
  sessionCategoryId,
  sessionStats,
  type LiftHistory,
  type NewBest,
} from './workout';
import type { GymState, Session, SetEntry } from './types';

type View =
  | { kind: 'workouts' }
  | { kind: 'lifts' }
  | { kind: 'workout'; id: string }
  | { kind: 'lift'; key: string };

function sessionTitle(state: GymState, session: Session): string {
  const id = sessionCategoryId(state, session.id);
  return state.categories.find((cat) => cat.id === id)?.name ?? 'Workout';
}

export function HistoryScreen() {
  const { state } = useGym();
  const [view, setView] = useState<View>({ kind: 'workouts' });
  const top = useRef<HTMLSpanElement>(null);
  const listScroll = useRef(0);
  const inDetail = view.kind === 'workout' || view.kind === 'lift';

  function openDetail(next: View) {
    listScroll.current = top.current?.closest('.main')?.scrollTop ?? 0;
    setView(next);
  }

  function switchList(kind: 'workouts' | 'lifts') {
    listScroll.current = 0;
    setView({ kind });
  }

  // Details open at the top; going back returns to the same place in the list.
  useLayoutEffect(() => {
    top.current?.closest('.main')?.scrollTo(0, inDetail ? 0 : listScroll.current);
  }, [inDetail]);

  const sessions = useMemo(
    () =>
      state
        ? state.sessions
            .filter((session) => session.programId === state.program.id)
            .sort((a, b) => compareSessions(b, a))
        : [],
    [state],
  );
  const lifts = useMemo(() => (state ? liftHistories(state) : []), [state]);
  const bests = useMemo(() => newBestsBySession(lifts), [lifts]);

  if (!state) return null;

  return (
    <>
      <span ref={top} />
      {renderView(state)}
    </>
  );

  function renderView(state: GymState) {
    if (view.kind === 'workout') {
      const session = sessions.find((item) => item.id === view.id);
      if (session) {
        return (
          <WorkoutDetail
            state={state}
            session={session}
            bests={bests.get(session.id) ?? []}
            onBack={() => setView({ kind: 'workouts' })}
          />
        );
      }
    }
    if (view.kind === 'lift') {
      const lift = lifts.find((item) => item.key === view.key);
      if (lift) return <LiftDetail lift={lift} onBack={() => setView({ kind: 'lifts' })} />;
    }

    const showLifts = view.kind === 'lifts' || view.kind === 'lift';
    return (
      <section className="screen">
        <header className="screen-head">
          <h1>History</h1>
        </header>
        <div className="segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={!showLifts} onClick={() => switchList('workouts')}>
            Workouts
          </button>
          <button type="button" aria-pressed={showLifts} onClick={() => switchList('lifts')}>
            Lifts
          </button>
        </div>
        {showLifts ? (
          <LiftList lifts={lifts} onOpen={(key) => openDetail({ kind: 'lift', key })} />
        ) : (
          <WorkoutList
            state={state}
            sessions={sessions}
            bests={bests}
            onOpen={(id) => openDetail({ kind: 'workout', id })}
          />
        )}
      </section>
    );
  }
}

function WorkoutList({
  state,
  sessions,
  bests,
  onOpen,
}: {
  state: GymState;
  sessions: Session[];
  bests: Map<string, NewBest[]>;
  onOpen: (id: string) => void;
}) {
  if (sessions.length === 0) {
    return <p className="muted">No workouts yet. Log a set and it shows up here.</p>;
  }

  const months: Array<{ label: string; sessions: Session[] }> = [];
  for (const session of sessions) {
    const label = formatDateKey(session.date, { month: 'long', year: 'numeric' });
    const current = months[months.length - 1];
    if (current?.label === label) current.sessions.push(session);
    else months.push({ label, sessions: [session] });
  }

  return months.map((month) => (
    <section key={month.label} className="list-group">
      <h2>
        {month.label}
        <small>
          {month.sessions.length} workout{month.sessions.length === 1 ? '' : 's'}
        </small>
      </h2>
      <ul className="list">
        {month.sessions.map((session) => {
          const stats = sessionStats(session, state.setEntries);
          const newBests = bests.get(session.id)?.length ?? 0;
          const details = [
            `${stats.sets} set${stats.sets === 1 ? '' : 's'}`,
            ...(stats.volume > 0 ? [formatVolume(stats.volume)] : []),
            ...(stats.minutes === null ? [] : [formatMinutes(stats.minutes)]),
          ];
          return (
            <li key={session.id}>
              <button type="button" className="list-item" onClick={() => onOpen(session.id)}>
                <span className="list-date">
                  <strong>{formatDateKey(session.date, { day: 'numeric' })}</strong>
                  {formatDateKey(session.date, { weekday: 'short' })}
                </span>
                <span className="list-text">
                  <span>{sessionTitle(state, session)}</span>
                  <small>{details.join(', ')}</small>
                </span>
                {!session.endedAt && <span className="tag">Open</span>}
                {session.endedAt && newBests > 0 && (
                  <span className="tag best">
                    {newBests} best{newBests === 1 ? '' : 's'}
                  </span>
                )}
                <span className="chevron">
                  <ChevronIcon />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}

function DetailHead({ title, sub, onBack }: { title: string; sub: string; onBack: () => void }) {
  return (
    <header className="detail-head">
      <button type="button" className="back-btn" onClick={onBack}>
        <BackIcon />
        History
      </button>
      <h1>{title}</h1>
      <p className="muted">{sub}</p>
    </header>
  );
}

function WorkoutDetail({
  state,
  session,
  bests,
  onBack,
}: {
  state: GymState;
  session: Session;
  bests: NewBest[];
  onBack: () => void;
}) {
  const { deleteSession } = useGym();
  const { deleteSet, undoToast } = useSetDeletion();
  const [error, setError] = useState<string | null>(null);

  const bySlot = new Map<string, SetEntry[]>();
  const ownSets = state.setEntries
    .filter((set) => set.sessionId === session.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const set of ownSets) {
    bySlot.set(set.programExerciseId, [...(bySlot.get(set.programExerciseId) ?? []), set]);
  }
  for (const note of state.exerciseNotes) {
    if (note.sessionId === session.id && !bySlot.has(note.programExerciseId)) {
      bySlot.set(note.programExerciseId, []);
    }
  }

  async function onDelete() {
    const count = ownSets.length;
    if (
      !window.confirm(
        `Delete this workout and its ${count} set${count === 1 ? '' : 's'}? This can't be undone.`,
      )
    ) {
      return;
    }
    try {
      await deleteSession(session.id);
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the workout');
    }
  }

  return (
    <section className="screen">
      <DetailHead
        title={sessionTitle(state, session)}
        sub={`${formatDateKeyLong(session.date)}${session.endedAt ? '' : ' (still open)'}`}
        onBack={onBack}
      />
      <SessionSummary stats={sessionStats(session, state.setEntries)} bests={bests} />
      <div className="stack">
        {[...bySlot].map(([slotId, sets]) => {
          const note = noteText(state.exerciseNotes, session.id, slotId);
          return (
            <article key={slotId} className="card">
              <h2 className="card-title">
                {state.programExercises.find((ex) => ex.id === slotId)?.name ?? 'Removed exercise'}
              </h2>
              {note && <p className="last-note">{note}</p>}
              <ol className="set-list">
                {[...sets].sort(inLogOrder).map((set, index) => (
                  <LoggedSet key={set.id} entry={set} number={index + 1} onDelete={deleteSet} />
                ))}
              </ol>
            </article>
          );
        })}
        {bySlot.size === 0 && <p className="muted">No sets in this workout.</p>}
      </div>
      {error && <p className="form-error">{error}</p>}
      <button type="button" className="btn danger delete-workout" onClick={() => void onDelete()}>
        Delete workout
      </button>
      {undoToast}
    </section>
  );
}

function LiftList({ lifts, onOpen }: { lifts: LiftHistory[]; onOpen: (key: string) => void }) {
  if (lifts.length === 0) {
    return <p className="muted">Log a few sets and each lift’s progress shows up here.</p>;
  }
  return (
    <ul className="list lifts">
      {lifts.map((lift) => (
        <li key={lift.key}>
          <button type="button" className="list-item" onClick={() => onOpen(lift.key)}>
            <span className="list-text">
              <span>{lift.name}</span>
              <small>
                {lift.points.length} workout{lift.points.length === 1 ? '' : 's'}
              </small>
            </span>
            <span className="list-value">
              {formatSet(lift.best.weight, lift.best.reps)}
              <small>best</small>
            </span>
            <span className="chevron">
              <ChevronIcon />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function LiftDetail({ lift, onBack }: { lift: LiftHistory; onBack: () => void }) {
  const bodyweight = lift.best.weight === 0;
  const topEstimate = Math.max(
    ...lift.points.flatMap((point) => point.sets.map((set) => estimatedMax(set))),
  );
  return (
    <section className="screen">
      <DetailHead
        title={lift.name}
        sub={`${lift.points.length} workout${lift.points.length === 1 ? '' : 's'} logged`}
        onBack={onBack}
      />
      <StatRow
        items={[
          { label: 'Best set', value: formatSet(lift.best.weight, lift.best.reps) },
          ...(bodyweight
            ? []
            : [{ label: 'Estimated 1-rep max', value: `${Math.round(topEstimate)} kg` }]),
        ]}
      />
      <div className="card">
        <LineChart
          title={bodyweight ? 'Most reps in a set' : 'Heaviest set, kg'}
          points={lift.points.map(({ sessionId, date, top }) => ({
            id: sessionId,
            date,
            value: bodyweight ? top.reps : top.weight,
            label: formatSet(top.weight, top.reps),
          }))}
        />
      </div>
      <table className="lift-table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Sets, kg × reps</th>
          </tr>
        </thead>
        <tbody>
          {[...lift.points].reverse().map((point) => (
            <tr key={point.sessionId}>
              <th scope="row">
                {formatDateKey(point.date, { day: 'numeric', month: 'short', year: 'numeric' })}
              </th>
              <td>{formatLastSetsCompact(point.sets)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
