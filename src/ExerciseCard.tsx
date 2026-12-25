import { useEffect, useRef, useState } from 'react';
import { formatDateKeyCompact } from './dates';
import { CheckIcon, ChevronIcon } from './icons';
import { formatSet } from './ids';
import type { LastSessionSnapshot } from './lastSession';
import { LoggedSet } from './LoggedSet';
import { formatLastSetsCompact, progressionBadge } from './progression';
import { isLoggable, SetFields, type SetValues } from './SetFields';
import type { HeaviestSet, ProgramExercise, SetEntry } from './types';

/** Ignore a second tap this soon after logging; nobody finishes a set that fast. */
const DOUBLE_TAP_MS = 600;

export type ExerciseCardProps = {
  exercise: ProgramExercise;
  open: boolean;
  onToggle: () => void;
  /** Sets logged in the open workout. */
  sets: SetEntry[];
  /** Rows to show: planned sets plus any the user added. */
  rowCount: number;
  lastTime: LastSessionSnapshot | null;
  best: HeaviestSet | null;
  /** Set in this workout that beat the lifetime best, if any. */
  newBestSetId: string | null;
  /** Weight and reps the next set starts from. */
  next: { weight: number; reps: number };
  note: string;
  lastNote: string;
  /** Exercise to move on to once every row is done. */
  upNext: string | null;
  onNextChange: (values: { weight: number; reps: number }) => void;
  onLog: (weight: number, reps: number) => Promise<void>;
  onDeleteSet: (entry: SetEntry) => void;
  onAddRow: () => void;
  onSaveNote: (text: string) => Promise<void>;
  onGoToNext: () => void;
};

export function ExerciseCard(props: ExerciseCardProps) {
  const { exercise, open, onToggle, sets, rowCount, lastTime } = props;
  const complete = sets.length >= rowCount;

  let summary = 'No sets logged yet';
  if (sets.length > 0) summary = `Today ${formatLastSetsCompact(sets)}`;
  else if (lastTime) summary = `Last ${formatLastSetsCompact(lastTime.sets)}`;

  return (
    <article className={`card exercise${open ? ' open' : ''}${complete ? ' complete' : ''}`}>
      <h2 className="exercise-title">
        <button type="button" className="exercise-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="exercise-name">
            <span>{exercise.name}</span>
            {!open && <small>{summary}</small>}
          </span>
          <span className={complete ? 'set-count complete' : 'set-count'}>
            {complete && <CheckIcon />}
            <span>
              {sets.length}/{rowCount}
            </span>
            <span className="visually-hidden">sets done</span>
          </span>
          <span className="chevron">
            <ChevronIcon />
          </span>
        </button>
      </h2>
      {open && <ExerciseBody {...props} />}
    </article>
  );
}

function ExerciseBody({
  exercise,
  sets,
  rowCount,
  lastTime,
  best,
  newBestSetId,
  next,
  note,
  lastNote,
  upNext,
  onNextChange,
  onLog,
  onDeleteSet,
  onAddRow,
  onSaveNote,
  onGoToNext,
}: ExerciseCardProps) {
  const [values, setValues] = useState<SetValues>(next);
  const lastLogAt = useRef(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValues({ weight: next.weight, reps: next.reps });
  }, [next.weight, next.reps]);

  const complete = sets.length >= rowCount;
  const lastSets = lastTime?.sets ?? [];
  const lastLabel = (index: number) =>
    lastSets[index] ? `last ${formatSet(lastSets[index].weight, lastSets[index].reps)}` : null;
  const hint = progressionBadge(lastSets);

  function change(nextValues: SetValues) {
    setError(null);
    setValues(nextValues);
    if (isLoggable(nextValues)) onNextChange(nextValues);
  }

  async function log() {
    if (!isLoggable(values)) {
      setError('Enter a weight and at least 1 rep');
      return;
    }
    if (Date.now() - lastLogAt.current < DOUBLE_TAP_MS) return;
    lastLogAt.current = Date.now();
    setError(null);
    try {
      await onLog(values.weight, values.reps);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log the set');
    }
  }

  return (
    <div className="exercise-body">
      {(lastTime || best) && (
        <dl className="facts">
          {lastTime && (
            <div>
              <dt>Last, {formatDateKeyCompact(lastTime.date)}</dt>
              <dd>{formatLastSetsCompact(lastSets)}</dd>
            </div>
          )}
          {best && (
            <div>
              <dt>Best</dt>
              <dd>{formatSet(best.weight, best.reps)}</dd>
            </div>
          )}
        </dl>
      )}

      <ol className="set-list">
        {sets.map((set, index) => (
          <LoggedSet
            key={set.id}
            entry={set}
            number={index + 1}
            detail={lastLabel(index)}
            isBest={set.id === newBestSetId}
            onDelete={onDeleteSet}
          />
        ))}

        {!complete && (
          <li className="set-panel current">
            <div className="set-panel-head">
              <p className="set-panel-title">Set {sets.length + 1}</p>
              {hint?.kind === 'earn-weight' && values.weight !== hint.suggestedWeight ? (
                <button
                  type="button"
                  className="hint-btn"
                  onClick={() => change({ ...values, weight: hint.suggestedWeight })}
                >
                  {hint.label}
                </button>
              ) : (
                <span className="set-detail">
                  {hint && hint.kind !== 'earn-weight' ? hint.label : lastLabel(sets.length)}
                </span>
              )}
            </div>
            <SetFields values={values} onChange={change} />
            {error && <p className="form-error">{error}</p>}
            <button type="button" className="btn primary log-btn" onClick={() => void log()}>
              Log set {sets.length + 1}
            </button>
          </li>
        )}

        {Array.from({ length: Math.max(0, rowCount - sets.length - 1) }, (_, offset) => {
          const index = sets.length + 1 + offset;
          return (
            <li key={`upcoming-${index}`} className="set-row upcoming">
              <span className="set-num">{index + 1}</span>
              <span className="set-detail">{lastLabel(index) ?? 'Up next'}</span>
            </li>
          );
        })}
      </ol>

      {complete && upNext && (
        <button type="button" className="btn primary log-btn" onClick={onGoToNext}>
          Next: {upNext}
        </button>
      )}

      <NoteField
        exerciseName={exercise.name}
        note={note}
        lastNote={lastNote}
        onSave={onSaveNote}
        onAddRow={onAddRow}
      />
    </div>
  );
}

function NoteField({
  exerciseName,
  note,
  lastNote,
  onSave,
  onAddRow,
}: {
  exerciseName: string;
  note: string;
  lastNote: string;
  onSave: (text: string) => Promise<void>;
  onAddRow: () => void;
}) {
  const [open, setOpen] = useState(Boolean(note));
  const [text, setText] = useState(note);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(note);
    if (note) setOpen(true);
  }, [note]);

  return (
    <>
      {lastNote && <p className="last-note">Last time: {lastNote}</p>}
      {open && (
        <textarea
          className="note-input"
          rows={2}
          value={text}
          placeholder="Form cues, seat height, how it felt"
          aria-label={`${exerciseName} note`}
          autoFocus={!note}
          onFocus={() => {
            focused.current = true;
          }}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            focused.current = false;
            if (!text.trim()) setOpen(false);
            if (text.trim() === note.trim()) return;
            setError(null);
            onSave(text).catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Could not save the note');
            });
          }}
        />
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="exercise-actions">
        <button type="button" className="btn quiet" onClick={onAddRow}>
          Add set
        </button>
        {!open && (
          <button type="button" className="btn quiet" onClick={() => setOpen(true)}>
            Add note
          </button>
        )}
      </div>
    </>
  );
}
