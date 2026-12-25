import { formatSet } from './ids';
import { formatVolume, type NewBest, type SessionStats } from './workout';

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export function StatRow({ items }: { items: Array<{ label: string; value: string }> }) {
  return (
    <dl className="stats">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SessionSummary({ stats, bests }: { stats: SessionStats; bests: NewBest[] }) {
  return (
    <>
      <StatRow
        items={[
          ...(stats.minutes === null ? [] : [{ label: 'Time', value: formatMinutes(stats.minutes) }]),
          { label: 'Sets', value: String(stats.sets) },
          { label: 'Total lifted', value: formatVolume(stats.volume) },
        ]}
      />
      {bests.length > 0 && (
        <div className="bests">
          <h3>{bests.length === 1 ? 'New best' : `${bests.length} new bests`}</h3>
          <ul>
            {bests.map(({ name, best, previous }) => (
              <li key={name}>
                <span>{name}</span>
                <span>
                  <strong>{formatSet(best.weight, best.reps)}</strong>
                  <small>was {formatSet(previous.weight, previous.reps)}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
