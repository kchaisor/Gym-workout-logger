import { useState } from 'react';
import type { SetValues } from './api';
import { parseSet, step, type SetDraft } from './setDraft';
import { useAction } from './useAction';

function Stepper({
  label,
  value,
  by,
  inputMode,
  onChange,
}: {
  label: string;
  value: string;
  by: number;
  inputMode: 'decimal' | 'numeric';
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="stepper">
        <button
          type="button"
          aria-label={`${label}: ${by} less`}
          onClick={() => onChange(step(value, -by))}
        >
          −
        </button>
        <input
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          aria-label={label}
          value={value}
          onFocus={(event) => event.target.select()}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-label={`${label}: ${by} more`}
          onClick={() => onChange(step(value, by))}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Weight, reps, RPE and an optional note, for a new set or for correcting one. */
export function SetForm({
  draft,
  submitLabel,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: SetDraft;
  submitLabel: string;
  onChange: (patch: Partial<SetDraft>) => void;
  onSubmit: (values: SetValues) => Promise<void>;
  onCancel?: () => void;
}) {
  const { busy, error, setError, run } = useAction();
  const [noteOpen, setNoteOpen] = useState(false);

  function change(patch: Partial<SetDraft>) {
    setError(null);
    onChange(patch);
  }

  function submit() {
    const parsed = parseSet(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    void run(async () => {
      await onSubmit(parsed.value);
      setNoteOpen(false);
      // Puts the keypad away so the list and rest timer are visible again.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  }

  return (
    <form
      className="set-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="set-form-main">
        <Stepper
          label="Weight (kg)"
          value={draft.weight}
          by={2.5}
          inputMode="decimal"
          onChange={(weight) => change({ weight })}
        />
        <Stepper
          label="Reps"
          value={draft.reps}
          by={1}
          inputMode="numeric"
          onChange={(reps) => change({ reps })}
        />
      </div>
      {(noteOpen || draft.notes || onCancel) && (
        <input
          type="text"
          value={draft.notes}
          placeholder="Note for this set"
          aria-label="Note for this set"
          onChange={(event) => change({ notes: event.target.value })}
        />
      )}
      <div className="set-form-foot">
        <label className="rpe">
          <span className="field-label">RPE</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="–"
            value={draft.rpe}
            onFocus={(event) => event.target.select()}
            onChange={(event) => change({ rpe: event.target.value })}
          />
        </label>
        {onCancel ? (
          <button type="button" className="btn tall" onClick={onCancel}>
            Cancel
          </button>
        ) : (
          !noteOpen &&
          !draft.notes && (
            <button type="button" className="btn tall" onClick={() => setNoteOpen(true)}>
              Note
            </button>
          )
        )}
        <button type="submit" className="btn primary tall grow" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
