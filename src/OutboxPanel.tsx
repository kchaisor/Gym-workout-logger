import { useState } from 'react';
import { api, type OutboxRow } from './api';
import { formatMoment } from './dates';
import { describeDispatch, describeSync } from './format';
import { LoadState } from './LoadState';
import { useAction } from './useAction';
import { useResource } from './useResource';

function workoutName(event: OutboxRow): string {
  const workout = event.payload_json.workout as { name?: unknown } | undefined;
  return typeof workout?.name === 'string' ? workout.name : event.event_type;
}

export function OutboxPanel() {
  const outbox = useResource(api.outbox);
  const [result, setResult] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  return (
    <section className="card panel">
      <h2>Liftwright sync</h2>
      <p className="hint">Each finished workout is sent to Liftwright, and tried again if that fails.</p>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            setResult(describeDispatch(await api.dispatchOutbox()));
            await outbox.reload();
          })
        }
      >
        {busy ? 'Sending…' : 'Dispatch / Retry now'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {result && <p role="status">{result}</p>}
      <LoadState resource={outbox} />
      {outbox.data?.length === 0 && <p className="hint">Nothing sent yet.</p>}
      <ul className="rows">
        {outbox.data?.map((event) => {
          const sync = describeSync(event);
          return (
            <li key={event.id}>
              <div className="row">
                <strong>{workoutName(event)}</strong>
                <span className={`badge ${sync.tone}`}>{sync.label}</span>
              </div>
              <small>
                Finished {formatMoment(event.created_at)} · {sync.detail}
              </small>
              {event.last_error && <small className="bad">Last error: {event.last_error}</small>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
