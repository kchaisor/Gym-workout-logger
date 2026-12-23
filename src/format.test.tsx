import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CompletionResult, ImportResult, PersonalRecord } from './api';
import { formatDateKey, formatPastDate, minutesUnderWay } from './dates';
import {
  describeDispatch,
  describeSync,
  formatSet,
  formatSetsShort,
  groupRecords,
  topSet,
  volumeOf,
} from './format';
import { ImportReport } from './ImportPanel';
import { SummaryDetails } from './SummarySheet';

const record = (patch: Partial<PersonalRecord>): PersonalRecord => ({
  exercise_name: 'Bench press',
  type: 'weight',
  value: 85,
  previous_value: 80,
  weight_kg: 85,
  reps: 5,
  set_id: 's1',
  ...patch,
});

/** Visible text, with tags as separators. */
function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
}

describe('sets', () => {
  it('names bodyweight sets instead of showing 0 kg', () => {
    expect(formatSet({ weight_kg: 82.5, reps: 8 })).toBe('82.5 kg × 8');
    expect(formatSet({ weight_kg: 0, reps: 12 })).toBe('Bodyweight × 12');
    expect(formatSetsShort([{ weight_kg: 80, reps: 8 }, { weight_kg: 0, reps: 9 }])).toBe(
      '80×8, BW×9',
    );
  });

  it('finds the top set and the volume', () => {
    const sets = [
      { weight_kg: 80, reps: 8 },
      { weight_kg: 85, reps: 3 },
      { weight_kg: 85, reps: 5 },
    ];
    expect(topSet(sets)).toEqual({ weight_kg: 85, reps: 5 });
    expect(topSet([])).toBeNull();
    expect(volumeOf(sets)).toBe(640 + 255 + 425);
  });
});

describe('groupRecords', () => {
  it('shows each record with what it beat', () => {
    const groups = groupRecords([
      record({}),
      record({ type: 'estimated_1rm', value: 99.17, previous_value: 95 }),
      record({ type: 'set_volume', value: 640, previous_value: 600, weight_kg: 80, reps: 8 }),
    ]);
    expect(groups).toEqual([
      {
        exercise: 'Bench press',
        lines: [
          { label: 'Heaviest weight', value: '85 kg × 5', was: '80 kg' },
          { label: 'Est. 1RM', value: '99.17 kg (85×5)', was: '95 kg' },
          { label: 'Best set volume', value: '640 kg (80×8)', was: '600 kg' },
        ],
      },
    ]);
  });

  it('gives a lift done for the first time one line', () => {
    const first = { exercise_name: 'Dip', previous_value: null };
    expect(groupRecords([record(first), record({ ...first, type: 'set_volume' })])).toEqual([
      { exercise: 'Dip', lines: [{ label: 'First time', value: '85 kg × 5', was: null }] },
    ]);
  });
});

describe('Liftwright sync wording', () => {
  const event = {
    status: 'pending' as const,
    attempts: 0,
    next_attempt_at: '2026-12-01T08:00:00.000Z',
    delivered_at: null,
  };

  it('tells queued, retrying, delivered and failed apart', () => {
    expect(describeSync(event)).toMatchObject({ label: 'Queued', tone: 'wait' });
    expect(describeSync({ ...event, attempts: 1 })).toMatchObject({
      label: 'Pending',
      detail: expect.stringContaining('1 try so far'),
    });
    expect(
      describeSync({ ...event, status: 'delivered', delivered_at: event.next_attempt_at }),
    ).toMatchObject({ label: 'Delivered', tone: 'good' });
    expect(describeSync({ ...event, status: 'failed', attempts: 8 })).toEqual({
      label: 'Failed',
      tone: 'bad',
      detail: 'Stopped after 8 tries',
    });
  });

  it('says what a dispatch did', () => {
    const none = { skipped: false as const, attempted: 0, delivered: 0, retrying: 0, failed: 0 };
    expect(describeDispatch({ skipped: true, reason: 'x' })).toContain('not connected');
    expect(describeDispatch(none)).toContain('Nothing is due');
    expect(describeDispatch({ ...none, attempted: 3, delivered: 2, retrying: 1 })).toBe(
      '2 delivered, 1 will be retried.',
    );
  });
});

describe('finished workout summary', () => {
  const completion = {
    alreadyCompleted: false,
    workout: { name: 'Push', totals: { set_count: 9, total_reps: 72, total_volume_kg: 5400 } },
    summary: {
      totals: { set_count: 3, exercise_count: 1, total_reps: 24, total_volume_kg: 1980.5 },
      exercises: [],
      personal_records: [record({})],
    },
    event: { id: 'e1', status: 'pending', attempts: 0 },
  } as unknown as CompletionResult;

  it('shows totals, records and sync status', () => {
    const text = textOf(<SummaryDetails completion={completion} />);
    expect(text).toContain('|Sets|3|');
    expect(text).toContain('|Reps|24|');
    expect(text).toContain('|Volume|1,980.5 |kg|');
    expect(text).toContain('|Heaviest weight|85 kg × 5|was 80 kg|');
    expect(text).toContain('|Queued|');
  });

  it('falls back to the workout itself for imported history, which has no event', () => {
    const imported = { ...completion, summary: null, event: null };
    const text = textOf(<SummaryDetails completion={imported} />);
    expect(text).toContain('|Sets|9|');
    expect(text).toContain('None this time.');
  });
});

describe('import report', () => {
  const result: ImportResult = {
    alreadyImported: false,
    importRun: {
      id: 'r1',
      source_hash: 'h',
      imported_workouts: 12,
      imported_sets: 90,
      created_at: '2026-12-01T08:00:00.000Z',
    },
    importedWorkouts: 12,
    importedSets: 90,
    warnings: ['Skipped set 4: its workout is not in the file'],
  };

  it('shows the counts and every warning', () => {
    const text = textOf(<ImportReport result={result} />);
    expect(text).toContain('12 workouts and 90 sets added');
    expect(text).toContain('Skipped set 4');
  });

  it('says when the history was there already', () => {
    const again = { ...result, alreadyImported: true, importedWorkouts: 0, importedSets: 0 };
    const text = textOf(<ImportReport result={{ ...again, warnings: [] }} />);
    expect(text).toContain('Already imported');
    expect(text).toContain('12 workouts, 90 sets');
    expect(text).not.toContain('Not carried over');
  });
});

describe('dates', () => {
  it('keeps calendar days on their own day and adds the year for older ones', () => {
    const now = new Date(2026, 11, 22);
    expect(formatDateKey('2026-12-01')).toMatch(/Tue.*1 Dec/);
    expect(formatPastDate('2026-12-01', now)).not.toContain('2026');
    expect(formatPastDate('2025-12-01', now)).toContain('2025');
  });

  it('hides a running time that means nothing', () => {
    const start = '2026-12-01T08:00:00.000Z';
    expect(minutesUnderWay(start, Date.parse(start) + 42 * 60_000)).toBe(42);
    expect(minutesUnderWay(start, Date.parse(start) + 9 * 3_600_000)).toBeNull();
  });
});
