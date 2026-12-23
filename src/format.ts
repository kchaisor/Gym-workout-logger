import type { DispatchSummary, OutboxRow, PersonalRecord, SetRow } from './api';
import { formatMoment } from './dates';

type Lift = Pick<SetRow, 'weight_kg' | 'reps'>;

export function formatNumber(value: number): string {
  return value.toLocaleString('en-AU', { maximumFractionDigits: 2 });
}

export function plural(count: number, noun: string): string {
  return `${formatNumber(count)} ${noun}${count === 1 ? '' : 's'}`;
}

export function formatSet({ weight_kg, reps }: Lift): string {
  return weight_kg ? `${formatNumber(weight_kg)} kg × ${reps}` : `Bodyweight × ${reps}`;
}

/** One line for a whole session, e.g. "80×8, 80×8, 80×7". */
export function formatSetsShort(sets: Lift[]): string {
  return sets
    .map(({ weight_kg, reps }) => `${weight_kg ? formatNumber(weight_kg) : 'BW'}×${reps}`)
    .join(', ');
}

/** The heaviest set, and the most reps at that weight. */
export function topSet<T extends Lift>(sets: T[]): T | null {
  return sets.reduce<T | null>(
    (best, set) =>
      !best ||
      set.weight_kg > best.weight_kg ||
      (set.weight_kg === best.weight_kg && set.reps > best.reps)
        ? set
        : best,
    null,
  );
}

export function volumeOf(sets: Lift[]): number {
  return sets.reduce((sum, set) => sum + set.weight_kg * set.reps, 0);
}

const RECORD_LABELS: Record<PersonalRecord['type'], string> = {
  weight: 'Heaviest weight',
  estimated_1rm: 'Est. 1RM',
  set_volume: 'Best set volume',
};

export type RecordLine = { label: string; value: string; was: string | null };
export type RecordGroup = { exercise: string; lines: RecordLine[] };

/** New records by exercise. A lift done for the first time gets one line, not three. */
export function groupRecords(records: PersonalRecord[]): RecordGroup[] {
  const groups = new Map<string, PersonalRecord[]>();
  for (const record of records) {
    groups.set(record.exercise_name, [...(groups.get(record.exercise_name) ?? []), record]);
  }
  return [...groups].map(([exercise, items]) => {
    if (items.every((item) => item.previous_value === null)) {
      return { exercise, lines: [{ label: 'First time', value: formatSet(items[0]), was: null }] };
    }
    return {
      exercise,
      lines: items.map((item) => ({
        label: RECORD_LABELS[item.type],
        value:
          item.type === 'weight'
            ? formatSet(item)
            : `${formatNumber(item.value)} kg (${formatSetsShort([item])})`,
        was: item.previous_value === null ? null : `${formatNumber(item.previous_value)} kg`,
      })),
    };
  });
}

export type SyncStatus = { label: string; tone: 'good' | 'wait' | 'bad'; detail: string };
type Delivery = Pick<OutboxRow, 'status' | 'attempts' | 'next_attempt_at' | 'delivered_at'>;

export function describeSync(event: Delivery): SyncStatus {
  const tries = event.attempts === 1 ? '1 try' : `${event.attempts} tries`;
  if (event.status === 'delivered') {
    const when = event.delivered_at ? formatMoment(event.delivered_at) : '';
    return { label: 'Delivered', tone: 'good', detail: `Liftwright has it. ${when}`.trim() };
  }
  if (event.status === 'failed') {
    return { label: 'Failed', tone: 'bad', detail: `Stopped after ${tries}` };
  }
  return event.attempts === 0
    ? { label: 'Queued', tone: 'wait', detail: 'Waiting to be sent to Liftwright' }
    : {
        label: 'Pending',
        tone: 'wait',
        detail: `${tries} so far. Next after ${formatMoment(event.next_attempt_at)}`,
      };
}

export function describeDispatch(summary: DispatchSummary): string {
  if (summary.skipped) return 'Liftwright is not connected yet, so events stay queued.';
  if (summary.attempted === 0) return 'Nothing is due to be sent right now.';
  const parts = [`${summary.delivered} delivered`];
  if (summary.retrying) parts.push(`${summary.retrying} will be retried`);
  if (summary.failed) parts.push(`${summary.failed} failed`);
  return `${parts.join(', ')}.`;
}
