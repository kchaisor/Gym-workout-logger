import { useState } from 'react';
import { api, type CompletionResult } from './api';
import { describeDispatch, describeSync, formatNumber, groupRecords } from './format';
import { Sheet } from './Sheet';
import { useAction } from './useAction';

export function SummarySheet({
  completion,
  onClose,
}: {
  completion: CompletionResult;
  onClose: () => void;
}) {
  return (
    <Sheet title="Workout finished" onClose={onClose}>
      <SummaryDetails completion={completion} />
      <button type="button" className="btn primary tall wide" onClick={onClose}>
        Done
      </button>
    </Sheet>
  );
}

export function SummaryDetails({ completion }: { completion: CompletionResult }) {
  const { workout, summary } = completion;
  const totals = summary?.totals ?? workout.totals;
  const records = groupRecords(summary?.personal_records ?? []);
  return (
    <>
      <p className="hint">{workout.name}</p>
      <dl className="stats">
        <div>
          <dt>Sets</dt>
          <dd>{formatNumber(totals.set_count)}</dd>
        </div>
        <div>
          <dt>Reps</dt>
          <dd>{formatNumber(totals.total_reps)}</dd>
        </div>
        <div>
          <dt>Volume</dt>
          <dd>
            {formatNumber(totals.total_volume_kg)} <small>kg</small>
          </dd>
        </div>
      </dl>
      <h3>New personal records</h3>
      {records.length === 0 && <p className="hint">None this time.</p>}
      <ul className="records">
        {records.map((group) => (
          <li key={group.exercise}>
            <strong>{group.exercise}</strong>
            {group.lines.map((line) => (
              <p key={line.label}>
                <span>{line.label}</span>
                <b>{line.value}</b>
                {line.was && <small>was {line.was}</small>}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {completion.event && <SyncLine event={completion.event} />}
    </>
  );
}

function SyncLine({ event: queued }: { event: NonNullable<CompletionResult['event']> }) {
  const [event, setEvent] = useState(queued);
  const [result, setResult] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const sync = describeSync(event);

  return (
    <div className="sync">
      <div className="row">
        <span className={`badge ${sync.tone}`}>{sync.label}</span>
        <span className="grow">{sync.detail}</span>
        {event.status === 'pending' && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setResult(describeDispatch(await api.dispatchOutbox()));
                const latest = (await api.outbox()).find((item) => item.id === event.id);
                if (latest) setEvent(latest);
              })
            }
          >
            {busy ? 'Sending…' : 'Send now'}
          </button>
        )}
      </div>
      {(error ?? result) && <p className="hint">{error ?? result}</p>}
    </div>
  );
}
