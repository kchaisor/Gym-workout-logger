import { createHmac } from 'node:crypto';
import type { GymRepository, OutboxRow, OutboxStatus } from './db/repository.js';

export const MAX_ATTEMPTS = 8;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Longer than a request can take, so a claimed row is never sent twice at once. */
export const LEASE_MS = 60_000;
/** Bounds one dispatch call; anything left is picked up by the next. */
const BATCH_SIZE = 50;

export type DispatchOptions = {
  webhookUrl: string | undefined;
  webhookSecret?: string | undefined;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  maxAttempts?: number;
};

export type DispatchSummary =
  | { skipped: true; reason: string }
  | { skipped: false; attempted: number; delivered: number; retrying: number; failed: number };

/** Wait after the nth failed attempt: 30s, 60s, 120s ... capped at an hour. */
export function backoffMs(attempts: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** (attempts - 1), MAX_DELAY_MS);
}

export function sign(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

function describeError(error: unknown, url: string): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const cause = error.cause as { code?: unknown } | undefined;
  const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
  // The webhook URL can carry a token, so it must not end up in the outbox.
  return `${error.message}${code}`.replaceAll(url, '[webhook url]').slice(0, 500);
}

/** Returns null when Liftwright accepted the event, otherwise what went wrong. */
async function send(
  row: OutboxRow,
  url: string,
  secret: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const body = JSON.stringify(row.payload_json);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': row.idempotency_key,
        'X-GymLogger-Event': row.event_type,
        'X-GymLogger-Signature': sign(body, secret),
      },
      body,
      // Following a redirect would turn the POST into a GET and look like success.
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok ? null : `HTTP ${response.status}`;
  } catch (error) {
    return describeError(error, url);
  }
}

/** Takes the next due event, hiding it from other dispatchers until the lease runs out. */
export function claimNext(repo: GymRepository, at: Date): Promise<OutboxRow | null> {
  const leaseUntil = new Date(at.getTime() + LEASE_MS);
  return repo.transaction((tx) => tx.claimDueOutbox(at.toISOString(), leaseUntil.toISOString()));
}

/**
 * Writes down how sending `row` (as claimed) went and returns its new status.
 * A result that arrives after someone else recorded this attempt changes nothing.
 */
export async function recordResult(
  repo: GymRepository,
  row: OutboxRow,
  error: string | null,
  at: Date,
  maxAttempts = MAX_ATTEMPTS,
): Promise<OutboxStatus> {
  const attempts = row.attempts + 1;
  const status = !error ? 'delivered' : attempts >= maxAttempts ? 'failed' : 'pending';
  const wait = status === 'pending' ? backoffMs(attempts) : 0;
  await repo.transaction((tx) =>
    tx.recordOutboxAttempt(row.id, {
      status,
      attempts,
      last_error: error,
      delivered_at: error ? null : at.toISOString(),
      next_attempt_at: new Date(at.getTime() + wait).toISOString(),
    }),
  );
  return status;
}

/**
 * Sends every due event. Delivery is at-least-once: if the process dies between
 * sending and recording, the event goes again with the same Idempotency-Key.
 * No transaction is open while a request is in flight.
 */
export async function dispatchOutbox(
  repo: GymRepository,
  {
    webhookUrl,
    webhookSecret,
    fetchImpl = fetch,
    now = () => new Date(),
    maxAttempts = MAX_ATTEMPTS,
  }: DispatchOptions,
): Promise<DispatchSummary> {
  if (!webhookUrl) return { skipped: true, reason: 'LIFTWRIGHT_WEBHOOK_URL not configured' };
  if (!webhookSecret) return { skipped: true, reason: 'LIFTWRIGHT_WEBHOOK_SECRET not configured' };

  const summary = { skipped: false as const, attempted: 0, delivered: 0, retrying: 0, failed: 0 };
  while (summary.attempted < BATCH_SIZE) {
    const row = await claimNext(repo, now());
    if (!row) break;
    const error = await send(row, webhookUrl, webhookSecret, fetchImpl);
    const status = await recordResult(repo, row, error, now(), maxAttempts);
    summary.attempted += 1;
    summary[status === 'pending' ? 'retrying' : status] += 1;
  }
  return summary;
}
