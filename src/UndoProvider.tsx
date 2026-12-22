import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { createRemover, type Notice, type Removal } from './undo';

type Undo = {
  /** Resolves to false when the thing is still there. */
  remove: (removal: Removal) => Promise<boolean>;
  /** Goes up whenever a delete, undo or import changed the log, so screens know to reload. */
  version: number;
  changed: () => void;
  notice: Notice | null;
  dismiss: () => void;
};

const UndoContext = createContext<Undo | null>(null);

export function useUndo(): Undo {
  const undo = useContext(UndoContext);
  if (!undo) throw new Error('useUndo needs an UndoProvider above it');
  return undo;
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [version, setVersion] = useState(0);
  const actions = useMemo(() => {
    const changed = () => setVersion((current) => current + 1);
    return { changed, dismiss: () => setNotice(null), remove: createRemover(setNotice, changed) };
  }, []);
  const value = useMemo(() => ({ ...actions, version, notice }), [actions, version, notice]);
  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}
