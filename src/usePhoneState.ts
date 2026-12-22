import { useCallback, useState } from 'react';

/**
 * Small things that belong to this phone rather than the workout log: the rest timer, its
 * settings, and exercises picked but not logged yet. Stored text that no longer fits is ignored.
 */
export function usePhoneState<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => value is T,
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return stored !== null && isValid(stored) ? stored : fallback;
    } catch {
      return fallback;
    }
  });
  const save = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Private browsing can refuse storage; it still works until the app closes.
      }
    },
    [key],
  );
  return [value, save];
}
