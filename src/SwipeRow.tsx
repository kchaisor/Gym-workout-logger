import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  DEFAULT_DELETE_ACTION_WIDTH_PX as REVEAL_PX,
  horizontalSwipeOffset,
  isSwipeExcludedTarget,
  resolveGestureLock,
  shouldAllowSwipeStart,
  swipeReleaseAction,
  type GestureLock,
} from './swipeReveal';

type Gesture = {
  pointerId: number;
  startX: number;
  startY: number;
  startOffset: number;
  lock: GestureLock;
};

/** Swipe left to reveal Delete, or all the way to delete at once, as in iOS lists. */
export function SwipeRow({
  label,
  onDelete,
  children,
}: {
  /** Names the row for screen readers, such as "set 2". */
  label: string;
  /** Resolves to false when the row is still there. */
  onDelete: () => Promise<boolean>;
  children: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  /** A swipe ends in a click on whatever is under the finger; that one is not a tap. */
  const swiped = useRef(false);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const revealed = offset > 0;

  useEffect(() => {
    if (!revealed) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOffset(0);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [revealed]);

  // Without this the browser also reads a quick swipe as a scroll that is still coasting, and
  // spends the next tap, usually Undo, on stopping it. React's own touch handlers cannot refuse.
  useEffect(() => {
    const row = wrap.current;
    const claimTouch = (event: TouchEvent) => {
      if (gesture.current?.lock === 'horizontal' && event.cancelable) event.preventDefault();
    };
    row?.addEventListener('touchmove', claimTouch, { passive: false });
    return () => row?.removeEventListener('touchmove', claimTouch);
  }, []);

  async function deleteRow() {
    setDeleting(true);
    setOffset(wrap.current?.clientWidth ?? REVEAL_PX);
    if (await onDelete()) return;
    setDeleting(false);
    setOffset(0);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    swiped.current = false;
    if (deleting || event.button !== 0) return;
    if (isSwipeExcludedTarget(event.target) || !shouldAllowSwipeStart(event.clientX)) return;
    gesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: offset,
      lock: 'pending',
    };
  }

  function offsetAt(event: PointerEvent<HTMLDivElement>, from: Gesture): number {
    const width = event.currentTarget.clientWidth;
    return horizontalSwipeOffset(from.startOffset, event.clientX - from.startX, width, REVEAL_PX);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    const before = current.lock;
    current.lock = resolveGestureLock(
      before,
      event.clientX - current.startX,
      event.clientY - current.startY,
    );
    if (current.lock === 'vertical') gesture.current = null;
    if (current.lock !== 'horizontal') return;
    if (before === 'pending') {
      event.currentTarget.setPointerCapture(event.pointerId);
      swiped.current = true;
      setDragging(true);
    }
    setOffset(offsetAt(event, current));
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
    if (current.lock !== 'horizontal') return;
    const action =
      event.type === 'pointercancel'
        ? 'close'
        : swipeReleaseAction(
            offsetAt(event, current),
            event.currentTarget.clientWidth,
            REVEAL_PX,
          );
    if (action === 'delete') void deleteRow();
    else setOffset(action === 'open' ? REVEAL_PX : 0);
  }

  return (
    <div
      ref={wrap}
      className="swipe-row"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={(event) => {
        if (!swiped.current) return;
        swiped.current = false;
        event.stopPropagation();
        event.preventDefault();
      }}
    >
      {revealed && (
        <button
          type="button"
          className="swipe-delete"
          style={{ width: Math.max(offset, REVEAL_PX) }}
          aria-label={`Delete ${label}`}
          disabled={deleting}
          onClick={() => void deleteRow()}
        >
          Delete
        </button>
      )}
      <div
        className={dragging ? 'swipe-content dragging' : 'swipe-content'}
        style={revealed ? { transform: `translate3d(${-offset}px, 0, 0)` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
