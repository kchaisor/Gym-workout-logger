import { useState } from 'react';
import { api, ApiError, type TargetBody, type TargetRow } from './api';
import { formatMoment } from './dates';
import { LoadState } from './LoadState';
import { describeTarget } from './setDraft';
import { Sheet } from './Sheet';
import { parseTarget, targetForm, type TargetForm } from './targetForm';
import { useAction } from './useAction';
import { useResource } from './useResource';

export function TargetsPanel() {
  const targets = useResource(api.targets);
  const [editing, setEditing] = useState<TargetRow | 'new' | null>(null);

  return (
    <section className="card panel">
      <div className="row">
        <h2>Liftwright targets</h2>
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          + Target
        </button>
      </div>
      <LoadState resource={targets} />
      {targets.data?.length === 0 && (
        <p className="hint">No targets yet. Liftwright sends them, or add your own.</p>
      )}
      <ul className="rows">
        {targets.data?.map((target) => (
          <li key={target.id}>
            <button
              type="button"
              className="row-btn"
              aria-label={`Edit target for ${target.exercise_name}`}
              onClick={() => setEditing(target)}
            >
              <strong>{target.exercise_name}</strong>
              <span>{describeTarget(target)}</span>
              {target.notes && <small>{target.notes}</small>}
              <small>
                {target.source === 'manual' ? 'Set by you' : `From ${target.source}`},{' '}
                {formatMoment(target.updated_at)}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <TargetSheet
          target={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void targets.reload();
          }}
        />
      )}
    </section>
  );
}

const NUMBERS = [
  ['weight', 'Weight (kg)', 'decimal'],
  ['sets', 'Sets', 'numeric'],
  ['reps', 'Reps', 'numeric'],
  ['rpe', 'RPE (optional)', 'decimal'],
] as const;

async function saveTarget(body: TargetBody): Promise<void> {
  try {
    await api.saveTarget(body);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      const message = 'This server is set to accept targets from Liftwright only.';
      throw new Error(message, { cause: error });
    }
    throw error;
  }
}

function TargetSheet({
  target,
  onClose,
  onSaved,
}: {
  target: TargetRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<TargetForm>(() => targetForm(target));
  const { busy, error, setError, run } = useAction();
  const change = (patch: Partial<TargetForm>) => setForm({ ...form, ...patch });

  return (
    <Sheet title={target ? 'Edit target' : 'New target'} onClose={onClose}>
      <form
        className="stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseTarget(form);
          if (!parsed.ok) {
            setError(parsed.error);
            return;
          }
          void run(async () => {
            await saveTarget(parsed.value);
            onSaved();
          });
        }}
      >
        <label className="field">
          <span className="field-label">Exercise</span>
          <input
            type="text"
            value={form.exercise}
            // The name is what identifies a target, so changing it would make a second one.
            readOnly={target !== null}
            autoComplete="off"
            autoCapitalize="words"
            onChange={(event) => change({ exercise: event.target.value })}
          />
        </label>
        <div className="field-grid">
          {NUMBERS.map(([field, label, inputMode]) => (
            <label key={field} className="field">
              <span className="field-label">{label}</span>
              <input
                type="text"
                inputMode={inputMode}
                autoComplete="off"
                value={form[field]}
                onChange={(event) => change({ [field]: event.target.value })}
              />
            </label>
          ))}
        </div>
        <label className="field">
          <span className="field-label">Notes (optional)</span>
          <textarea
            rows={2}
            value={form.notes}
            onChange={(event) => change({ notes: event.target.value })}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary tall" disabled={busy}>
          {busy ? 'Saving…' : 'Save target'}
        </button>
      </form>
    </Sheet>
  );
}
