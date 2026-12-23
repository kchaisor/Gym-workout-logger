import { HttpError } from './errors.js';

const WINDOW_MS = 60_000;
/** High enough for a phone logging a session, low enough to stop a flood of writes. */
const MAX_REQUESTS = 5_000;

const hits = new Map<string, { count: number; resetAt: number }>();

/** Counts this caller and refuses the request once the window is full. */
export function checkRateLimit(key: string, now = Date.now()): void {
  const current = hits.get(key);
  if (!current || current.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  current.count += 1;
  if (current.count > MAX_REQUESTS) {
    throw new HttpError(429, 'Too many requests. Wait a moment and try again.');
  }
}
