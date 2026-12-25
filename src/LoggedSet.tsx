import { useEffect, useRef, useState } from 'react';
import { EditIcon } from './icons';
import { formatSet } from './ids';
import { isLoggable, SetFields, type SetValues } from './SetFields';
import { SetSwipeRow } from './SetSwipeRow';
import { useGym } from './store';
import type { SetEntry } from './types';

/** A saved set: swipe left to delete, or open it to change weight and reps. */
export function LoggedSet({
  entry,
  number,
  detail,
  isBest,
  onDelete,
}: {
  entry: SetEntry;
  number: number;
  detail?: string | null;
  isBest?: boolean;
  onDelete: (entry: SetEntry) => void;
}) {
  const { updateSet } = useGym();
  const [draft, setDraft] = useState<SetValues | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [swipeOpen, setSwipeOpen] = useState(false);
  const rowRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!swipeOpen) return;
    function closeOnOutsideTap(event: PointerEvent) {
      if (event.target instanceof Node && rowRef.current?.contains(event.target)) return;
      setSwipeOpen(false);
    }
    document.addEventListener('pointerdown', closeOnOutsideTap, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsideTap, true);
  }, [swipeOpen]);

  async function save() {
    if (!draft || !isLoggable(draft)) {
      setError('Enter a weight and at least 1 rep');
      return;
    }
    try {
      await updateSet(entry.id, draft);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the set');
    }
  }

  if (draft) {
    return (
      <li className="set-panel" ref={rowRef}>
        <p className="set-panel-title">Edit set {number}</p>
        <SetFields
          values={draft}
          onChange={(values) => {
            setError(null);
            setDraft(values);
          }}
        />
        {error && <p className="form-error">{error}</p>}
        <div className="set-edit-actions">
          <button type="button" className="btn danger" onClick={() => onDelete(entry)}>
            Delete
          </button>
          <button type="button" className="btn ghost" onClick={() => setDraft(null)}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()}>
            Save
          </button>
        </div>
      </li>
    );
  }

  return (
    <li ref={rowRef}>
      <SetSwipeRow
        setId={entry.id}
        enabled
        isOpen={swipeOpen}
        onOpen={() => setSwipeOpen(true)}
        onClose={() => setSwipeOpen(false)}
        onDelete={() => onDelete(entry)}
      >
        <span className="set-num">{number}</span>
        <span className="set-value">{formatSet(entry.weight, entry.reps)}</span>
        <span className="set-detail">
          {isBest ? <span className="tag best">New best</span> : detail}
        </span>
        <button
          type="button"
          className="icon-btn plain"
          aria-label={`Edit set ${number}`}
          onClick={() => {
            setError(null);
            setSwipeOpen(false);
            setDraft({ weight: entry.weight, reps: entry.reps });
          }}
        >
          <EditIcon />
        </button>
      </SetSwipeRow>
    </li>
  );
}
