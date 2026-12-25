import { useEffect, useState } from 'react';
import { useGym } from './store';
import type { SetEntry } from './types';

const UNDO_MS = 6000;

/** Delete a set and offer to put it back for a few seconds. */
export function useSetDeletion() {
  const { removeSet, restoreSet } = useGym();
  const [deleted, setDeleted] = useState<SetEntry | null>(null);

  useEffect(() => {
    if (!deleted) return;
    const id = window.setTimeout(() => setDeleted(null), UNDO_MS);
    return () => window.clearTimeout(id);
  }, [deleted]);

  function deleteSet(entry: SetEntry) {
    void removeSet(entry.id)
      .then(() => setDeleted(entry))
      .catch(() => undefined);
  }

  const undoToast = deleted && (
    <div className="toast" role="status">
      <span>Set deleted</span>
      <button
        type="button"
        className="toast-btn"
        onClick={() => {
          setDeleted(null);
          void restoreSet(deleted).catch(() => undefined);
        }}
      >
        Undo
      </button>
    </div>
  );

  return { deleteSet, undoToast };
}
