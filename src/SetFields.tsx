import { useEffect, useState } from 'react';
import { trimNum } from './ids';
import { parseEntry, stepStickyReps, stepStickyWeight } from './logControls';

/** Weight and reps being entered. null means the typed text is not a usable number. */
export type SetValues = { weight: number | null; reps: number | null };

export function isLoggable(values: SetValues): values is { weight: number; reps: number } {
  return values.weight !== null && values.reps !== null && values.reps > 0;
}

function StepperField({
  label,
  kind,
  value,
  step,
  onChange,
}: {
  label: string;
  kind: 'weight' | 'reps';
  value: number | null;
  step: number;
  onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState(value === null ? '' : trimNum(value));

  // Follow outside changes (steppers, suggestions) without disturbing half-typed text.
  useEffect(() => {
    setText((current) =>
      value === null || parseEntry(current, kind) === value ? current : trimNum(value),
    );
  }, [value, kind]);

  function stepBy(delta: number) {
    const next =
      kind === 'weight' ? stepStickyWeight(value ?? 0, delta) : stepStickyReps(value ?? 0, delta);
    setText(trimNum(next));
    onChange(next);
  }

  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <div className="stepper-row">
        <button
          type="button"
          className="step-btn"
          aria-label={`${label}: ${step} less`}
          onClick={() => stepBy(-step)}
        >
          −
        </button>
        <input
          className="stepper-input"
          inputMode={kind === 'weight' ? 'decimal' : 'numeric'}
          enterKeyHint="done"
          autoComplete="off"
          aria-label={label}
          aria-invalid={value === null}
          value={text}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setText(event.target.value);
            onChange(parseEntry(event.target.value, kind));
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <button
          type="button"
          className="step-btn"
          aria-label={`${label}: ${step} more`}
          onClick={() => stepBy(step)}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function SetFields({
  values,
  onChange,
}: {
  values: SetValues;
  onChange: (values: SetValues) => void;
}) {
  return (
    <div className="set-fields">
      <StepperField
        label="Weight, kg"
        kind="weight"
        step={2.5}
        value={values.weight}
        onChange={(weight) => onChange({ ...values, weight })}
      />
      <StepperField
        label="Reps"
        kind="reps"
        step={1}
        value={values.reps}
        onChange={(reps) => onChange({ ...values, reps })}
      />
    </div>
  );
}
