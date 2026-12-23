import { useState } from 'react';
import { api, type ImportResult } from './api';
import { formatMoment } from './dates';
import { plural } from './format';
import { useUndo } from './UndoProvider';
import { useAction } from './useAction';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('That is not a complete Gym Log backup. Export it again and use the whole file.');
  }
}

export function ImportPanel() {
  const { changed } = useUndo();
  const [pasted, setPasted] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const { busy, error, run } = useAction();

  function importFrom(read: () => Promise<string>) {
    setResult(null);
    void run(async () => {
      setResult(await api.importHistory(parseJson(await read())));
      setPasted('');
      changed();
    });
  }

  return (
    <section className="card panel">
      <h2>Import old history</h2>
      <p className="hint">
        In the old app, open Settings and export a backup. Then choose that file here, or paste what
        is in it. Importing twice is safe.
      </p>
      <label className={busy ? 'btn file off' : 'btn file'}>
        Choose backup file
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Cleared so choosing the same file again still counts as a change.
            event.target.value = '';
            if (file) importFrom(() => file.text());
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">Or paste the backup</span>
        <textarea
          rows={3}
          value={pasted}
          placeholder="{ &quot;version&quot;: 1, … }"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setPasted(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="btn"
        disabled={busy || !pasted.trim()}
        onClick={() => importFrom(() => Promise.resolve(pasted))}
      >
        {busy ? 'Importing…' : 'Import pasted backup'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {result && <ImportReport result={result} />}
    </section>
  );
}

export function ImportReport({ result }: { result: ImportResult }) {
  const { importRun } = result;
  return (
    <div className="notice good" role="status">
      <strong>{result.alreadyImported ? 'Already imported' : 'Import finished'}</strong>
      <p>
        {result.alreadyImported
          ? `This history came across on ${formatMoment(importRun.created_at)} (${plural(importRun.imported_workouts, 'workout')}, ${plural(importRun.imported_sets, 'set')}). Nothing was added this time.`
          : `${plural(result.importedWorkouts, 'workout')} and ${plural(result.importedSets, 'set')} added.`}
      </p>
      {result.warnings.length > 0 && (
        <>
          <p>Not carried over:</p>
          <ul>
            {result.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
