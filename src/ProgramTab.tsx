import { useState } from 'react';
import { api, type TemplateView } from './api';
import { ExercisePicker } from './ExercisePicker';
import { LoadState } from './LoadState';
import { useUndo } from './UndoProvider';
import { useAction } from './useAction';
import { useResource } from './useResource';

export function ProgramTab({ onStart }: { onStart: (template: TemplateView) => Promise<void> }) {
  const { version } = useUndo();
  const templates = useResource(() => api.templates(), version);
  const [editing, setEditing] = useState<TemplateView | 'new' | null>(null);
  const { busy, error, run } = useAction();

  if (editing) {
    return (
      <TemplateEditor
        template={editing === 'new' ? null : editing}
        onDone={() => {
          setEditing(null);
          void templates.reload();
        }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Program</h1>
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          + New day
        </button>
      </header>
      <LoadState resource={templates} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {templates.data?.length === 0 && (
        <p className="empty">Set up a training day, such as Push, to start it in one tap.</p>
      )}
      <div className="stack">
        {templates.data?.map((template) => (
          <article key={template.id} className="card">
            <h3>{template.name}</h3>
            <ol className="day-list">
              {template.exercises.map((item) => (
                <li key={item.id}>
                  {item.exercise_name}
                  {item.default_notes && <small>{item.default_notes}</small>}
                </li>
              ))}
            </ol>
            <div className="row">
              <button
                type="button"
                className="btn primary grow"
                disabled={busy}
                aria-label={`Start ${template.name}`}
                onClick={() => void run(() => onStart(template))}
              >
                Start
              </button>
              {!template.locked && (
                <button
                  type="button"
                  className="btn"
                  aria-label={`Edit ${template.name}`}
                  onClick={() => setEditing(template)}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`${template.locked ? 'Unlock' : 'Lock'} ${template.name}`}
                onClick={() =>
                  void run(async () => {
                    await api.setTemplateLocked(template.id, !template.locked);
                    await templates.reload();
                  })
                }
              >
                {template.locked ? 'Unlock to edit' : 'Lock'}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function TemplateEditor({
  template,
  onDone,
  onCancel,
}: {
  template: TemplateView | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [exercises, setExercises] = useState(
    () => template?.exercises.map((item) => item.exercise_name) ?? [],
  );
  const [picking, setPicking] = useState(false);
  const { busy, error, setError, run } = useAction();

  function move(index: number, by: number) {
    const next = [...exercises];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setExercises(next);
  }

  function save() {
    if (!name.trim()) {
      setError('Give the day a name');
      return;
    }
    const body = { name: name.trim(), locked: template?.locked ?? false, exercises };
    void run(async () => {
      if (template) await api.replaceTemplate(template.id, body);
      else await api.createTemplate(body);
      onDone();
    });
  }

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>{template ? 'Edit day' : 'New day'}</h1>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </header>
      <label className="field">
        <span className="field-label">Name</span>
        <input
          type="text"
          value={name}
          placeholder="Push"
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <ol className="edit-list">
        {exercises.map((exercise, index) => (
          <li key={exercise}>
            <span>{exercise}</span>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Move ${exercise} up`}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Move ${exercise} down`}
              disabled={index === exercises.length - 1}
              onClick={() => move(index, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove ${exercise}`}
              onClick={() => setExercises(exercises.filter((item) => item !== exercise))}
            >
              ✕
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn tall wide" onClick={() => setPicking(true)}>
        + Add exercise
      </button>
      <button type="button" className="btn primary tall wide" disabled={busy} onClick={save}>
        {busy ? 'Saving…' : 'Save day'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {template && (
        <button
          type="button"
          className="btn danger tall wide"
          disabled={busy}
          onClick={() => {
            const question = `Delete ${template.name} for good? Its past workouts stay.`;
            if (!window.confirm(question)) return;
            void run(async () => {
              await api.deleteTemplate(template.id);
              onDone();
            });
          }}
        >
          Delete day
        </button>
      )}
      {picking && (
        <ExercisePicker
          exclude={exercises}
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setExercises([...exercises, picked]);
            setPicking(false);
          }}
        />
      )}
    </section>
  );
}
