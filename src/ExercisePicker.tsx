import { useState } from 'react';
import { api } from './api';
import { LoadState } from './LoadState';
import { cleanName, nameKey } from './server/names';
import { Sheet } from './Sheet';
import { useResource } from './useResource';
import { uniqueNames } from './workoutPlan';

async function knownExercises(): Promise<string[]> {
  const [templates, records, targets] = await Promise.all([
    api.templates(true),
    api.records(),
    api.targets(),
  ]);
  return uniqueNames([
    ...templates.flatMap((template) => template.exercises.map((item) => item.exercise_name)),
    ...records.map((record) => record.exercise_name),
    ...targets.map((target) => target.exercise_name),
  ]);
}

/** Pick an exercise used before, or type a new one. */
export function ExercisePicker({
  exclude,
  onPick,
  onClose,
}: {
  /** Names already in the list being added to. */
  exclude: string[];
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  const known = useResource(knownExercises);
  const [search, setSearch] = useState('');
  const typed = cleanName(search);
  const key = nameKey(search);
  const taken = new Set(exclude.map(nameKey));
  const names = known.data ?? [];
  const matches = names.filter((name) => !taken.has(nameKey(name)) && nameKey(name).includes(key));
  const isNew = key !== '' && !taken.has(key) && !names.some((name) => nameKey(name) === key);

  return (
    <Sheet title="Add exercise" onClose={onClose}>
      <input
        type="text"
        value={search}
        placeholder="Search or type a new name"
        aria-label="Exercise name"
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="done"
        onChange={(event) => setSearch(event.target.value)}
      />
      {taken.has(key) && <p className="hint">Already in the list.</p>}
      <ul className="pick-list">
        {isNew && (
          <li>
            <button type="button" className="pick new" onClick={() => onPick(typed)}>
              Add “{typed}”
            </button>
          </li>
        )}
        {matches.map((name) => (
          <li key={name}>
            <button type="button" className="pick" onClick={() => onPick(name)}>
              {name}
            </button>
          </li>
        ))}
      </ul>
      <LoadState resource={known} />
    </Sheet>
  );
}
