import { useState } from 'react';
import { api, type SetRow, type SetValues } from './api';
import { formatPastDate } from './dates';
import { formatSet, formatSetsShort, plural, topSet } from './format';
import { SetForm } from './SetForm';
import {
  describeTarget,
  draftFromSet,
  draftFromTarget,
  previousSession,
  suggestSet,
  type SetDraft,
} from './setDraft';
import { SwipeRow } from './SwipeRow';
import { useUndo } from './UndoProvider';
import { useResource } from './useResource';
import type { PlannedExercise } from './workoutPlan';

/** The current workout, the one before, and one spare in case another is still open. */
const HISTORY_SESSIONS = 3;

export function ExerciseCard({
  exercise,
  workoutId,
  expanded,
  onToggle,
  onExpand,
  onLog,
  onUpdated,
  onRemove,
}: {
  exercise: PlannedExercise;
  workoutId: string;
  expanded: boolean;
  onToggle: () => void;
  onExpand: () => void;
  onLog: (values: SetValues) => Promise<void>;
  onUpdated: (set: SetRow) => void;
  /** Only for an exercise picked by hand that has no sets yet. */
  onRemove?: () => void;
}) {
  const { remove } = useUndo();
  const history = useResource(() => api.exerciseHistory(exercise.name, HISTORY_SESSIONS));
  /** What has been typed over the suggestion since the last set was logged. */
  const [typed, setTyped] = useState<Partial<SetDraft>>({});
  const [editing, setEditing] = useState<{ id: string; draft: SetDraft } | null>(null);

  const { sets } = exercise;
  const target = history.data?.target ?? null;
  const previous = previousSession(history.data?.sessions ?? [], workoutId);
  const record = history.data?.records?.best_weight;
  const best = topSet([...(record ? [record] : []), ...sets.filter((set) => set.reps > 0)]);
  const draft = { ...suggestSet(sets, target, previous), ...typed };
  /** One form at a time, so a correction cannot be logged as a new set by mistake. */
  const correcting = sets.some((set) => set.id === editing?.id);
  const progress = target ? `${sets.length}/${target.target_sets}` : String(sets.length);
  const complete = sets.length >= (target?.target_sets ?? 1);

  return (
    <article className={expanded ? 'card exercise open' : 'card exercise'}>
      <button type="button" className="exercise-head" aria-expanded={expanded} onClick={onToggle}>
        <span className="exercise-name">
          <h3>{exercise.name}</h3>
          {previous && (
            <small>
              Last {formatPastDate(previous.workout_date)}: {formatSetsShort(previous.sets)}
            </small>
          )}
        </span>
        <span
          className={complete ? 'count done' : 'count'}
          aria-label={`${plural(sets.length, 'set')} logged${target ? ` of ${target.target_sets}` : ''}`}
        >
          {progress}
        </span>
      </button>

      {target && (
        <div className="target">
          <div>
            <span className="field-label">Liftwright target</span>
            <strong>{describeTarget(target)}</strong>
            {target.notes && <p>{target.notes}</p>}
          </div>
          <button
            type="button"
            className="btn accent"
            aria-label={`Apply target for ${exercise.name}`}
            onClick={() => {
              setTyped(({ notes = '' }) => ({ ...draftFromTarget(target), notes }));
              onExpand();
            }}
          >
            Apply target
          </button>
        </div>
      )}

      {expanded && (
        <div className="exercise-body">
          {exercise.cue && <p className="cue">{exercise.cue}</p>}
          {sets.length > 0 && (
            <ol className="sets">
              {sets.map((set, index) => (
                <li key={set.id}>
                  {editing?.id === set.id ? (
                    <SetForm
                      draft={editing.draft}
                      submitLabel={`Save set ${index + 1}`}
                      onChange={(patch) =>
                        setEditing({ id: set.id, draft: { ...editing.draft, ...patch } })
                      }
                      onSubmit={async (values) => {
                        onUpdated(await api.updateSet(set.id, values));
                        setEditing(null);
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <LoggedSet
                      set={set}
                      position={index + 1}
                      onEdit={() => setEditing({ id: set.id, draft: draftFromSet(set) })}
                      onDelete={() =>
                        remove({
                          message: `Set ${index + 1} deleted`,
                          remove: () => api.deleteSet(set.id),
                          restore: () => api.restoreSet(set.id),
                        })
                      }
                    />
                  )}
                </li>
              ))}
            </ol>
          )}
          {!correcting && (
            <SetForm
              draft={draft}
              submitLabel={`Log set ${sets.length + 1}`}
              onChange={(patch) => setTyped((current) => ({ ...current, ...patch }))}
              onSubmit={async (values) => {
                await onLog(values);
                setTyped({});
              }}
            />
          )}
          <div className="row">
            <small className="hint">
              {history.error
                ? 'Could not load last time’s numbers.'
                : best
                  ? `Best ${formatSet(best)}`
                  : ''}
            </small>
            {onRemove && (
              <button type="button" className="link" onClick={onRemove}>
                Remove exercise
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function LoggedSet({
  set,
  position,
  onEdit,
  onDelete,
}: {
  set: SetRow;
  position: number;
  onEdit: () => void;
  onDelete: () => Promise<boolean>;
}) {
  const [deleting, setDeleting] = useState(false);
  return (
    <SwipeRow label={`set ${position}`} onDelete={onDelete}>
      <div className="set-row">
        <button
          type="button"
          className="set-main"
          aria-label={`Edit set ${position}: ${formatSet(set)}`}
          onClick={onEdit}
        >
          <span className="set-num">{position}</span>
          <span className="set-value">
            {formatSet(set)}
            {set.notes && <small>{set.notes}</small>}
          </span>
          {set.rpe !== null && <span className="set-rpe">RPE {set.rpe}</span>}
        </button>
        <button
          type="button"
          className="icon-btn quiet"
          aria-label={`Delete set ${position}`}
          disabled={deleting}
          onClick={() => {
            setDeleting(true);
            void onDelete().then(() => setDeleting(false));
          }}
        >
          ✕
        </button>
      </div>
    </SwipeRow>
  );
}
