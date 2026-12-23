import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, claimNext, LEASE_MS, MAX_ATTEMPTS } from '../outbox.js';
import { completeWorkout } from '../workouts.js';
import {
  logWorkout,
  startTestApp,
  STORAGES,
  type Json,
  type SetSpec,
  type TestApp,
} from './helpers.js';

const WEBHOOK = 'https://liftwright.test/hook?token=private';
const SETS: SetSpec[] = [
  ['Bench press', 80, 8],
  ['Bench press', 85, 5],
  ['Barbell row', 70, 8],
];

function fakeFetch(...statuses: Array<number | Error>) {
  return vi.fn<typeof fetch>(async () => {
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0];
    if (next instanceof Error) throw next;
    return new Response(null, { status: next });
  });
}

describe('backoffMs', () => {
  it('doubles from 30 seconds and stops at an hour', () => {
    expect([1, 2, 3, 7, 8, 30].map((n) => backoffMs(n) / 1000)).toEqual([
      30, 60, 120, 1920, 3600, 3600,
    ]);
  });
});

describe.each(STORAGES)('completing a workout (%s)', (storage) => {
  let app: TestApp;
  afterEach(() => app.close());

  it('queues one event with the whole session in it', async () => {
    app = await startTestApp(storage);
    const { id } = await logWorkout(app, SETS, { name: 'Push', notes: 'Felt good' });
    const { status, body } = await app.call('POST', `/api/workouts/${id}/complete`);

    expect(status).toBe(200);
    expect(body.alreadyCompleted).toBe(false);
    expect(body.workout.completed_at).toBe(app.clock.now().toISOString());
    expect(body.summary.totals).toEqual({
      set_count: 3,
      exercise_count: 2,
      total_reps: 21,
      total_volume_kg: 1625,
    });

    const { events } = (await app.call('GET', '/api/outbox')).body;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_type: 'workout.completed',
      idempotency_key: `workout.completed:${id}`,
      status: 'pending',
      attempts: 0,
    });
    expect(events[0].payload_json).toMatchObject({
      recipient: '@Liftwright',
      workout: { id, name: 'Push', notes: 'Felt good' },
      summary: body.summary,
    });
    expect(events[0].payload_json.sets).toHaveLength(3);
    expect(body.summary.exercises[0]).toEqual({
      exercise_name: 'Bench press',
      set_count: 2,
      total_reps: 13,
      total_volume_kg: 1065,
      top_set: { weight_kg: 85, reps: 5 },
      best_estimated_1rm: 101.33,
    });
  });

  it('is safe to repeat, one after another or at once', async () => {
    app = await startTestApp(storage);
    const { id } = await logWorkout(app, SETS);
    const replies = await Promise.all(
      [1, 2, 3].map(() => app.call('POST', `/api/workouts/${id}/complete`)),
    );
    expect(replies.filter((reply) => !reply.body.alreadyCompleted)).toHaveLength(1);

    app.clock.advance(60_000);
    const later = await app.call('POST', `/api/workouts/${id}/complete`);
    expect(later.body.alreadyCompleted).toBe(true);
    expect(later.body.workout.completed_at).toBe(replies[0].body.workout.completed_at);
    expect(later.body.summary).toEqual(replies[0].body.summary);
    expect((await app.call('GET', '/api/outbox')).body.events).toHaveLength(1);
  });

  it('keeps neither the completion nor the event if the transaction fails', async () => {
    app = await startTestApp(storage);
    const { id } = await logWorkout(app, SETS);
    const attempt = app.repo.transaction(async (tx) => {
      await completeWorkout(tx, id, app.clock.now().toISOString());
      throw new Error('power cut');
    });
    await expect(attempt).rejects.toThrow('power cut');

    expect((await app.call('GET', `/api/workouts/${id}`)).body.workout.completed_at).toBeNull();
    expect((await app.call('GET', '/api/outbox')).body.events).toEqual([]);
  });

  it('refuses a second row with the same idempotency key', async () => {
    app = await startTestApp(storage);
    const { id } = await logWorkout(app, SETS);
    await app.call('POST', `/api/workouts/${id}/complete`);
    const inserted = await app.repo.transaction(async (tx) => {
      const [row] = await tx.listOutbox({ limit: 1 });
      return tx.insertOutbox({ ...row, id: 'another-id' });
    });
    expect(inserted).toBe(false);
  });
});

describe.each(STORAGES)('dispatching (%s)', (storage) => {
  let app: TestApp;
  afterEach(() => app.close());

  const dispatch = async () => (await app.call('POST', '/api/outbox/dispatch')).body;
  const event = async (): Promise<Json> => (await app.call('GET', '/api/outbox')).body.events[0];

  async function startWithEvent(fetchImpl: typeof fetch, secret = 'webhook-secret'): Promise<string> {
    app = await startTestApp(storage, {
      fetchImpl,
      liftwrightWebhookUrl: WEBHOOK,
      liftwrightWebhookSecret: secret,
    });
    const { id } = await logWorkout(app, SETS);
    await app.call('POST', `/api/workouts/${id}/complete`);
    return id;
  }

  it('delivers once with a verifiable signature', async () => {
    const fetchImpl = fakeFetch(202);
    const id = await startWithEvent(fetchImpl, 'webhook-secret');

    expect(await dispatch()).toEqual({
      skipped: false,
      attempted: 1,
      delivered: 1,
      retrying: 0,
      failed: 0,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    const body = init!.body as string;
    expect(url).toBe(WEBHOOK);
    expect(init!.method).toBe('POST');
    expect(init!.headers).toEqual({
      'Content-Type': 'application/json',
      'Idempotency-Key': `workout.completed:${id}`,
      'X-GymLogger-Event': 'workout.completed',
      'X-GymLogger-Signature': `sha256=${createHmac('sha256', 'webhook-secret').update(body).digest('hex')}`,
    });
    expect(JSON.parse(body).workout.id).toBe(id);
    expect(await event()).toMatchObject({
      status: 'delivered',
      attempts: 1,
      last_error: null,
      delivered_at: app.clock.now().toISOString(),
    });

    app.clock.advance(24 * 60 * 60_000);
    expect(await dispatch()).toMatchObject({ attempted: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does nothing, harmlessly, when no webhook secret is configured', async () => {
    const fetchImpl = fakeFetch(200);
    app = await startTestApp(storage, { fetchImpl, liftwrightWebhookUrl: WEBHOOK });
    const { id } = await logWorkout(app, SETS);
    await app.call('POST', `/api/workouts/${id}/complete`);
    const before = await event();

    expect(await dispatch()).toEqual({
      skipped: true,
      reason: 'LIFTWRIGHT_WEBHOOK_SECRET not configured',
    });
    expect(await event()).toEqual(before);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('waits out the backoff, then retries the identical event', async () => {
    const fetchImpl = fakeFetch(503, 200);
    await startWithEvent(fetchImpl);

    expect(await dispatch()).toMatchObject({ attempted: 1, retrying: 1 });
    expect(await event()).toMatchObject({
      status: 'pending',
      attempts: 1,
      last_error: 'HTTP 503',
      next_attempt_at: new Date(app.clock.now().getTime() + 30_000).toISOString(),
    });

    app.clock.advance(29_999);
    expect(await dispatch()).toMatchObject({ attempted: 0 });
    app.clock.advance(1);
    expect(await dispatch()).toMatchObject({ delivered: 1 });
    const [first, second] = fetchImpl.mock.calls.map(([, init]) => init!);
    expect(second.body).toBe(first.body);
    expect(second.headers).toEqual(first.headers);
  });

  it('gives up after the last attempt', async () => {
    const fetchImpl = fakeFetch(500);
    await startWithEvent(fetchImpl);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      expect(await dispatch()).toMatchObject(
        attempt < MAX_ATTEMPTS ? { retrying: 1, failed: 0 } : { retrying: 0, failed: 1 },
      );
      app.clock.advance(backoffMs(attempt));
    }
    expect(await event()).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    expect(await dispatch()).toMatchObject({ attempted: 0 });
    expect((await app.call('GET', '/api/outbox?status=failed')).body.events).toHaveLength(1);
    expect((await app.call('GET', '/api/outbox?status=pending')).body.events).toEqual([]);
  });

  it('counts redirects as failures and never stores the webhook address', async () => {
    const error = new TypeError(`could not reach ${WEBHOOK}`, { cause: { code: 'ECONNREFUSED' } });
    const fetchImpl = fakeFetch(302, error);
    await startWithEvent(fetchImpl);
    await dispatch();
    expect(await event()).toMatchObject({ status: 'pending', last_error: 'HTTP 302' });
    expect(fetchImpl.mock.calls[0][1]!.redirect).toBe('manual');

    app.clock.advance(30_000);
    await dispatch();
    expect((await event()).last_error).toBe('could not reach [webhook url] (ECONNREFUSED)');
  });

  it('does nothing, harmlessly, when no webhook is configured', async () => {
    const fetchImpl = fakeFetch(200);
    app = await startTestApp(storage, { fetchImpl });
    const { id } = await logWorkout(app, SETS);
    await app.call('POST', `/api/workouts/${id}/complete`);
    const before = await event();

    expect(await dispatch()).toEqual({
      skipped: true,
      reason: 'LIFTWRIGHT_WEBHOOK_URL not configured',
    });
    expect(await event()).toEqual(before);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends a row to only one of two dispatchers, and recovers if that one dies', async () => {
    const fetchImpl = fakeFetch(200);
    await startWithEvent(fetchImpl);
    // A dispatcher that claims the event and is never heard from again.
    expect(await claimNext(app.repo, app.clock.now())).not.toBeNull();
    expect(await dispatch()).toMatchObject({ attempted: 0 });

    app.clock.advance(LEASE_MS);
    expect(await dispatch()).toMatchObject({ delivered: 1 });
  });

  it('works over a real connection', async () => {
    const received: Array<{ key: unknown; body: Json }> = [];
    const liftwright = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        received.push({ key: request.headers['idempotency-key'], body: JSON.parse(body) });
        response.end('thanks');
      });
    });
    await new Promise<void>((resolve) => liftwright.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = liftwright.address() as AddressInfo;
      app = await startTestApp(storage, {
        liftwrightWebhookUrl: `http://127.0.0.1:${port}/hook`,
        liftwrightWebhookSecret: 'webhook-secret',
      });
      const { id } = await logWorkout(app, SETS);
      await app.call('POST', `/api/workouts/${id}/complete`);
      expect(await dispatch()).toMatchObject({ delivered: 1 });
      expect(received).toMatchObject([{ key: `workout.completed:${id}`, body: { workout: { id } } }]);
    } finally {
      liftwright.closeAllConnections();
      await new Promise((resolve) => liftwright.close(resolve));
    }
  });
});
