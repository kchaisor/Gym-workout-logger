import { useEffect, useState, type FormEvent } from 'react';
import { DownIcon, TrashIcon, UpIcon } from './icons';
import { exercisesFor, sortedCategories, useGym } from './store';

export function ProgramScreen({ onLocked }: { onLocked: () => void }) {
  const {
    state,
    setTitle,
    lockProgram,
    unlockProgram,
    addCategory,
    renameCategory,
    removeCategory,
    moveCategory,
    addExercise,
    renameExercise,
    removeExercise,
    moveExercise,
    swapExercise,
  } = useGym();
  const [title, setTitleDraft] = useState(state?.program.title ?? '');
  const [newDay, setNewDay] = useState('');
  const [newLifts, setNewLifts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const [swapName, setSwapName] = useState('');

  useEffect(() => {
    setTitleDraft(state?.program.title ?? '');
  }, [state?.program.title]);

  if (!state) return null;
  const locked = state.program.locked;
  const categories = sortedCategories(state);
  const exerciseNames = [
    ...new Set(state.programExercises.filter((ex) => !ex.retired).map((ex) => ex.name)),
  ].sort((a, b) => a.localeCompare(b));

  async function onSwap(event: FormEvent) {
    event.preventDefault();
    if (!swappingId) return;
    setMessage(null);
    try {
      await swapExercise(swappingId, swapName);
      setSwappingId(null);
      setSwapName('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not swap');
    }
  }

  async function onLock() {
    setMessage(null);
    try {
      await lockProgram();
      onLocked();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not lock');
    }
  }

  async function onUnlock() {
    if (!window.confirm('Unlock to edit days and exercises? Your logged sets stay.')) {
      return;
    }
    setMessage(null);
    setSwappingId(null);
    setSwapName('');
    await unlockProgram();
  }

  async function saveTitle() {
    if (title.trim() === state?.program.title) return;
    if (title.trim()) await setTitle(title);
    else setTitleDraft(state?.program.title ?? '');
  }

  async function onAddDay(event: FormEvent) {
    event.preventDefault();
    await addCategory(newDay);
    setNewDay('');
  }

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>{locked ? state.program.title : 'Edit program'}</h1>
        {locked && (
          <button className="btn ghost" type="button" onClick={() => void onUnlock()}>
            Edit
          </button>
        )}
      </header>
      <p className="muted screen-intro">
        {locked
          ? 'Locked while you train. Swap replaces one exercise and keeps its history.'
          : 'Set up your days and exercises, then lock the program to start logging.'}
      </p>

      {message && (
        <p className="form-error" role="alert">
          {message}
        </p>
      )}

      <datalist id="exercise-names">
        {exerciseNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {!locked && (
        <label className="field">
          <span>Program name</span>
          <input
            value={title}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={() => void saveTitle()}
            maxLength={48}
          />
        </label>
      )}

      <div className="stack">
        {categories.map((cat, index) => {
          const lifts = exercisesFor(state, cat.id);
          return (
            <article key={cat.id} className="card">
              <div className="row-between">
                {locked ? (
                  <h2 className="card-title">{cat.name}</h2>
                ) : (
                  <input
                    className="inline-name day-name"
                    defaultValue={cat.name}
                    onBlur={(event) => void renameCategory(cat.id, event.target.value)}
                    aria-label="Day name"
                  />
                )}
                {!locked && (
                  <div className="icon-row">
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={index === 0}
                      aria-label={`Move ${cat.name} up`}
                      onClick={() => void moveCategory(cat.id, -1)}
                    >
                      <UpIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={index === categories.length - 1}
                      aria-label={`Move ${cat.name} down`}
                      onClick={() => void moveCategory(cat.id, 1)}
                    >
                      <DownIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger-text"
                      aria-label={`Remove ${cat.name}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${cat.name} and its exercises? Past workouts stay in History.`,
                          )
                        ) {
                          void removeCategory(cat.id);
                        }
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                )}
              </div>
              <ul className="lift-list">
                {lifts.map((lift, liftIndex) => (
                  <li key={lift.id} className={swappingId === lift.id ? 'swapping' : undefined}>
                    {locked && swappingId === lift.id ? (
                      <form className="swap-form" onSubmit={(event) => void onSwap(event)}>
                        <input
                          value={swapName}
                          onChange={(event) => setSwapName(event.target.value)}
                          placeholder="Replacement name"
                          list="exercise-names"
                          aria-label="Replacement exercise"
                          autoFocus
                        />
                        <div className="btn-pair">
                          <button className="btn primary" type="submit">
                            Save
                          </button>
                          <button
                            className="btn ghost"
                            type="button"
                            onClick={() => {
                              setSwappingId(null);
                              setSwapName('');
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : locked ? (
                      <>
                        <span>{lift.name}</span>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => {
                            setSwappingId(lift.id);
                            setSwapName('');
                            setMessage(null);
                          }}
                        >
                          Swap
                        </button>
                      </>
                    ) : (
                      <input
                        className="inline-name"
                        defaultValue={lift.name}
                        onBlur={(event) => void renameExercise(lift.id, event.target.value)}
                        aria-label="Exercise name"
                      />
                    )}
                    {!locked && (
                      <div className="icon-row">
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={liftIndex === 0}
                          aria-label={`Move ${lift.name} up`}
                          onClick={() => void moveExercise(lift.id, -1)}
                        >
                          <UpIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={liftIndex === lifts.length - 1}
                          aria-label={`Move ${lift.name} down`}
                          onClick={() => void moveExercise(lift.id, 1)}
                        >
                          <DownIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger-text"
                          aria-label={`Remove ${lift.name}`}
                          onClick={() => {
                            if (
                              window.confirm(`Remove ${lift.name}? Past workouts stay in History.`)
                            ) {
                              void removeExercise(lift.id);
                            }
                          }}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {!locked && (
                <form
                  className="add-row"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = newLifts[cat.id] ?? '';
                    void addExercise(cat.id, name).then(() => {
                      setNewLifts((prev) => ({ ...prev, [cat.id]: '' }));
                    });
                  }}
                >
                  <input
                    value={newLifts[cat.id] ?? ''}
                    onChange={(event) =>
                      setNewLifts((prev) => ({ ...prev, [cat.id]: event.target.value }))
                    }
                    placeholder="New exercise"
                    aria-label={`New exercise for ${cat.name}`}
                  />
                  <button className="btn ghost" type="submit">
                    Add
                  </button>
                </form>
              )}
            </article>
          );
        })}
      </div>

      {!locked && (
        <form className="card add-row" onSubmit={(event) => void onAddDay(event)}>
          <input
            value={newDay}
            onChange={(event) => setNewDay(event.target.value)}
            placeholder="New day, e.g. Pull"
            aria-label="New day"
          />
          <button className="btn ghost" type="submit">
            Add day
          </button>
        </form>
      )}
      {!locked && (
        <button className="btn primary lock-btn" type="button" onClick={() => void onLock()}>
          Lock and start logging
        </button>
      )}
    </section>
  );
}
