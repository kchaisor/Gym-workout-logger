import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from './api';

export type Resource<T> = {
  data: T | null;
  /** Set when the latest load failed; `data` then still holds the last good answer. */
  error: string | null;
  reload: () => Promise<void>;
  /** For showing a saved change at once, ahead of the next reload. */
  setData: (update: (data: T) => T) => void;
};

/**
 * Loads on mount, when `version` changes, and when the app comes back to the front. Only the
 * newest request counts, so a slow old answer cannot replace a newer one. To load a different
 * thing, give the component a different `key`.
 */
export function useResource<T>(load: () => Promise<T>, version: number | string = 0): Resource<T> {
  const [data, setState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    newest.current += 1;
    const request = newest.current;
    try {
      const next = await loadRef.current();
      if (request !== newest.current) return;
      setState(next);
      setError(null);
    } catch (err) {
      if (request === newest.current) setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, version]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  const setData = useCallback((update: (current: T) => T) => {
    setState((current) => (current === null ? current : update(current)));
  }, []);

  return { data, error, reload, setData };
}
