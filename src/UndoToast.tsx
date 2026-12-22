import { useEffect } from 'react';
import { useUndo } from './UndoProvider';

const VISIBLE_MS = 6_000;

export function UndoToast() {
  const { notice, dismiss } = useUndo();

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(dismiss, VISIBLE_MS);
    return () => window.clearTimeout(id);
  }, [notice, dismiss]);

  if (!notice) return null;
  const { message, undo } = notice;
  return (
    <div className="toast" role="status">
      <span>{message}</span>
      {undo && (
        <button
          type="button"
          onClick={() => {
            dismiss();
            void undo();
          }}
        >
          Undo
        </button>
      )}
    </div>
  );
}
