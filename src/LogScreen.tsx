import { useEffect, useMemo, useState } from 'react';
import { formatDateKey, isDateKey, todayLocalDateKey } from './dates';
import { ExerciseCard } from './ExerciseCard';
import { noteText } from './exerciseNotes';
import { emptyLogDraft, rowCountForExercise, stickyForExercise } from './logDraft';
import { primeRestSound } from './restAlert';
import { formatMinutes, SessionSummary } from './SessionSummary';
import { Sheet } from './Sheet';
import { exercisesFor, sortedCategories, useGym } from './store';
import { useSetDeletion } from './UndoToast';
import {
  inLogOrder,
  isStaleSession,
  isToday,
  lastTimeForExercise,
  liftHistories,
  liftKey,
  newBestsBySession,
  sessionEndTime,
  sessionStats,
  suggestedCategoryId,
} from './workout';
import type { ProgramExercise, Session, SetEntry } from './types';

/** Sets to plan for a lift that has never been logged. */
const FIRST_TIME_SETS = 3;
const FIRST_TIME_REPS = 8;

export function LogScreen({
  categoryId,
  onSelectCategory,
  onNeedProgram,
}: {
  /** Day picked by the user; null follows the program rotation. */
  categoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  onNeedProgram: () => void;
}) {
  const { state, openSession, startSession, setSessionDate } = useGym();
  const [draftDate, setDraftDate] = useState(todayLocalDateKey);
  const [actionError, setActionError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [keptSessionId, setKeptSessionId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { deleteSet, undoToast } = useSetDeletion();
  const [, tick] = useState(0);

  // Keeps the elapsed time and the unfinished-workout check current.
  useEffect(() => {
    if (!openSession) return;
    const id = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [openSession?.id]);

  useEffect(() => {
    if (!saved) return;
    const id = window.setTimeout(() => setSaved(false), 4000);
    return () => window.clearTimeout(id);
  }, [saved]);

  const sessionSets = useMemo(
    () =>
      state && openSession
        ? state.setEntries.filter((set) => set.sessionId === openSession.id).sort(inLogOrder)
        : [],
    [openSession, state],
  );
  const suggested = useMemo(
    () => (state ? suggestedCategoryId(state, openSession) : null),
    [openSession, state],
  );

  if (!state) return null;

  if (!state.program.locked) {
    return (
      <section className="screen empty">
        <h1>Lock your program to start</h1>
        <p className="muted">
          Logging uses your weekly program. Check the days and exercises, then lock it so nothing
          moves while you train.
        </p>
        <button className="btn primary" type="button" onClick={onNeedProgram}>
          Open program
        </button>
      </section>
    );
  }

  const categories = sortedCategories(state);
  const activeId = categories.some((cat) => cat.id === categoryId) ? categoryId : suggested;
  const selectedDate = openSession?.date ?? draftDate;
  const stale =
    openSession !== null &&
    openSession.id !== keptSessionId &&
    isStaleSession(openSession, state.setEntries);
  const elapsed = openSession
    ? Math.max(0, Math.floor((Date.now() - Date.parse(openSession.startedAt)) / 60_000))
    : null;
  const trainedIds = new Set(sessionSets.map((set) => set.programExerciseId));

  async function onDateChange(next: string) {
    if (!isDateKey(next)) return;
    setActionError(null);
    if (!openSession) {
      setDraftDate(next);
      return;
    }
    try {
      await setSessionDate(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not change the date');
    }
  }

  async function onStart() {
    setActionError(null);
    try {
      await startSession(selectedDate);
      if (activeId) onSelectCategory(activeId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not start the workout');
    }
  }

  return (
    <section className="screen log-screen">
      <header className="log-header">
        <div className="log-header-row">
          <label className="date-pill">
            <span className="date-pill-day">
              {isToday(selectedDate)
                ? 'Today'
                : formatDateKey(selectedDate, { weekday: 'short', day: 'numeric', month: 'short' })}
            </span>
            <span className="date-pill-sub">
              {elapsed === null || stale ? 'Change date' : formatMinutes(elapsed)}
            </span>
            <input
              type="date"
              aria-label="Workout date"
              value={selectedDate}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker?.();
                } catch {
                  // Safari opens its own picker on tap.
                }
              }}
              onChange={(event) => void onDateChange(event.target.value)}
            />
          </label>
          {openSession ? (
            <button className="btn finish-btn" type="button" onClick={() => setFinishing(true)}>
              Finish
            </button>
          ) : (
            <button className="btn primary" type="button" onClick={() => void onStart()}>
              Start workout
            </button>
          )}
        </div>
        <div className="day-tabs" role="tablist" aria-label="Program day">
          {categories.map((cat) => {
            const lifts = exercisesFor(state, cat.id);
            const trained = lifts.filter((ex) => trainedIds.has(ex.id)).length;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={cat.id === activeId}
                onClick={() => onSelectCategory(cat.id)}
              >
                {cat.name}
                {trained > 0 && (
                  <small>
                    {trained}/{lifts.length}
                  </small>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {stale && openSession && (
        <div className="banner">
          <p>
            Your{' '}
            {formatDateKey(openSession.date, { weekday: 'long', day: 'numeric', month: 'short' })}{' '}
            workout is still open. New sets will be added to it.
          </p>
          <div className="btn-pair">
            <button className="btn primary" type="button" onClick={() => setFinishing(true)}>
              Finish it
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() => setKeptSessionId(openSession.id)}
            >
              Keep it open
            </button>
          </div>
        </div>
      )}

      {actionError && <p className="form-error">{actionError}</p>}

      {activeId && (
        <DayExercises
          key={activeId}
          categoryId={activeId}
          sessionSets={sessionSets}
          selectedDate={selectedDate}
          onLogged={() => onSelectCategory(activeId)}
          onDeleteSet={deleteSet}
        />
      )}

      {undoToast}
      {saved && !undoToast && (
        <div className="toast" role="status">
          <span>Workout saved to History</span>
        </div>
      )}

      {finishing && openSession && (
        <FinishSheet
          session={openSession}
          onClose={() => setFinishing(false)}
          onFinished={(kept) => {
            setFinishing(false);
            setSaved(kept);
            setDraftDate(todayLocalDateKey());
            onSelectCategory(null);
          }}
        />
      )}
    </section>
  );
}

function DayExercises({
  categoryId,
  sessionSets,
  selectedDate,
  onLogged,
  onDeleteSet,
}: {
  categoryId: string;
  sessionSets: SetEntry[];
  selectedDate: string;
  onLogged: () => void;
  onDeleteSet: (entry: SetEntry) => void;
}) {
  const { state, openSession, heaviest, logSet, setExerciseNote, setStickyDraft, addDraftSetRow } =
    useGym();

  const exercises = state ? exercisesFor(state, categoryId) : [];
  const lastTimes = useMemo(
    () =>
      new Map(
        (state ? exercisesFor(state, categoryId) : []).map((ex) => [
          ex.id,
          state ? lastTimeForExercise(state, ex.id, openSession?.id) : null,
        ]),
      ),
    [categoryId, openSession?.id, state],
  );

  const newBests = useMemo(
    () =>
      state && openSession
        ? (newBestsBySession(liftHistories(state)).get(openSession.id) ?? [])
        : [],
    [openSession, state],
  );

  function newBestSetId(exercise: ProgramExercise, sets: SetEntry[]): string | null {
    const best = newBests.find((item) => liftKey(item.name) === liftKey(exercise.name))?.best;
    if (!best) return null;
    return sets.find((set) => set.weight === best.weight && set.reps === best.reps)?.id ?? null;
  }

  function progress(exercise: ProgramExercise) {
    const sets = sessionSets.filter((set) => set.programExerciseId === exercise.id);
    const planned = lastTimes.get(exercise.id)?.sets.length ?? FIRST_TIME_SETS;
    const rowCount = rowCountForExercise(
      state?.logDraft ?? emptyLogDraft(),
      exercise.id,
      planned,
      sets.length,
    );
    return { sets, rowCount, complete: sets.length >= rowCount };
  }

  const [openId, setOpenId] = useState<string | null>(
    () => exercises.find((ex) => !progress(ex).complete)?.id ?? null,
  );

  if (!state) return null;
  if (exercises.length === 0) return <p className="muted">No exercises on this day.</p>;

  return (
    <div className="stack">
      {exercises.map((exercise, index) => {
        const { sets, rowCount } = progress(exercise);
        const lastTime = lastTimes.get(exercise.id) ?? null;
        // Prefer what comes after this exercise, then anything skipped earlier.
        const upNext = [...exercises.slice(index + 1), ...exercises.slice(0, index)].find(
          (ex) => !progress(ex).complete,
        );
        const lastSet = lastTime?.sets[0];
        const startFrom = sets[sets.length - 1] ?? lastSet;

        return (
          <ExerciseCard
            key={exercise.id}
            exercise={exercise}
            open={openId === exercise.id}
            onToggle={() => setOpenId(openId === exercise.id ? null : exercise.id)}
            sets={sets}
            rowCount={rowCount}
            lastTime={lastTime}
            best={heaviest.get(exercise.id) ?? null}
            newBestSetId={newBestSetId(exercise, sets)}
            next={stickyForExercise(
              state.logDraft ?? emptyLogDraft(),
              exercise.id,
              startFrom?.weight ?? 0,
              startFrom?.reps ?? FIRST_TIME_REPS,
            )}
            note={noteText(state.exerciseNotes, openSession?.id, exercise.id)}
            lastNote={
              lastSet
                ? noteText(state.exerciseNotes, lastSet.sessionId, lastSet.programExerciseId)
                : ''
            }
            upNext={upNext?.name ?? null}
            onNextChange={(values) =>
              void setStickyDraft(exercise.id, values).catch(() => undefined)
            }
            onLog={async (weight, reps) => {
              if (state.prefs.restAlert) primeRestSound();
              onLogged();
              await logSet(exercise.id, weight, reps, selectedDate);
            }}
            onDeleteSet={onDeleteSet}
            onAddRow={() => void addDraftSetRow(exercise.id).catch(() => undefined)}
            onSaveNote={(text) => setExerciseNote(exercise.id, text, selectedDate)}
            onGoToNext={() => setOpenId(upNext?.id ?? null)}
          />
        );
      })}
    </div>
  );
}

function FinishSheet({
  session,
  onClose,
  onFinished,
}: {
  session: Session;
  onClose: () => void;
  onFinished: (kept: boolean) => void;
}) {
  const { state, endSession } = useGym();
  const [error, setError] = useState<string | null>(null);
  if (!state) return null;

  const stats = sessionStats(session, state.setEntries, sessionEndTime(session, state.setEntries));
  const hasNotes = state.exerciseNotes.some((note) => note.sessionId === session.id);
  const empty = stats.sets === 0 && !hasNotes;
  const bests = newBestsBySession(liftHistories(state)).get(session.id) ?? [];

  async function finish() {
    try {
      await endSession();
      onFinished(!empty);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish the workout');
    }
  }

  return (
    <Sheet title={empty ? 'Nothing logged yet' : 'Finish workout?'} onClose={onClose}>
      {empty ? (
        <p className="muted">This workout has no sets, so it won’t be saved.</p>
      ) : (
        <SessionSummary stats={stats} bests={bests} />
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="btn-col">
        <button className="btn primary" type="button" onClick={() => void finish()}>
          {empty ? 'Discard workout' : 'Finish workout'}
        </button>
        <button className="btn ghost" type="button" onClick={onClose}>
          Keep going
        </button>
      </div>
    </Sheet>
  );
}
