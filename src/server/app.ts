import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { requireViewer } from './auth.js';
import { OUTBOX_STATUSES, type GymRepository, type OutboxStatus } from './db/repository.js';
import { badRequest, HttpError } from './errors.js';
import { checkRateLimit } from './rateLimit.js';
import { exerciseHistory, lifetimeRecords } from './exercises.js';
import { importHistory, parseHistory } from './importer.js';
import { dispatchOutbox } from './outbox.js';
import { created, ok, Router } from './router.js';
import { serveStatic } from './static.js';
import { readTarget, readTargetList, requireLiftwright, upsertTargets } from './targets.js';
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  patchTemplate,
  readTemplateInput,
  replaceTemplate,
} from './templates.js';
import { queryNumber } from './validate.js';
import {
  addSet,
  completeWorkout,
  createWorkout,
  getWorkout,
  listWorkouts,
  patchSet,
  patchWorkout,
  readNewSet,
  readSetPatch,
  readWorkoutInput,
  setSetDeleted,
  setWorkoutDeleted,
} from './workouts.js';

export type AppOptions = {
  repo: GymRepository;
  liftwrightWebhookUrl?: string | undefined;
  liftwrightWebhookSecret?: string | undefined;
  liftwrightApiSecret?: string | undefined;
  /** Folder holding the built frontend; API only when left out. */
  staticDir?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/** Years of training is well under a megabyte or two of JSON; this leaves plenty of room. */
const IMPORT_MAX_BYTES = 25_000_000;

function outboxStatus(value: string | null): OutboxStatus | undefined {
  if (value === null) return undefined;
  const status = OUTBOX_STATUSES.find((item) => item === value);
  if (!status) throw badRequest(`status must be one of ${OUTBOX_STATUSES.join(', ')}`);
  return status;
}

function buildRouter(options: AppOptions): Router {
  const { repo, now = () => new Date() } = options;
  const at = () => now().toISOString();
  const router = new Router();

  router.on('GET', '/api/health', async () => {
    await repo.transaction((tx) => tx.listOutbox({ limit: 1 }));
    return ok({ ok: true, storage: repo.storage, timestamp: at() });
  });

  router.on('GET', '/api/templates', async ({ query }) => {
    const includeRetired = query.get('includeRetired') === 'true';
    return ok({ templates: await repo.transaction((tx) => listTemplates(tx, includeRetired)) });
  });
  router.on('POST', '/api/templates', async ({ json }) => {
    const input = readTemplateInput(await json());
    return created({ template: await repo.transaction((tx) => createTemplate(tx, input, at())) });
  });
  router.on('GET', '/api/templates/:id', async ({ params, query }) => {
    const includeRetired = query.get('includeRetired') === 'true';
    return ok({
      template: await repo.transaction((tx) => getTemplate(tx, params.id, includeRetired)),
    });
  });
  router.on('PUT', '/api/templates/:id', async ({ params, json }) => {
    const input = readTemplateInput(await json());
    return ok({
      template: await repo.transaction((tx) => replaceTemplate(tx, params.id, input, at())),
    });
  });
  router.on('PATCH', '/api/templates/:id', async ({ params, json }) => {
    const input = readTemplateInput(await json());
    return ok({
      template: await repo.transaction((tx) => patchTemplate(tx, params.id, input, at())),
    });
  });
  router.on('DELETE', '/api/templates/:id', async ({ params }) => {
    await repo.transaction((tx) => deleteTemplate(tx, params.id));
    return ok({ deleted: true, id: params.id });
  });

  router.on('GET', '/api/workouts', async ({ query }) => {
    const page = {
      limit: queryNumber(query, 'limit', 50, { min: 1, max: 200 }),
      offset: queryNumber(query, 'offset', 0, { min: 0, max: 1_000_000 }),
    };
    const includeDeleted = query.get('includeDeleted') === 'true';
    const result = await repo.transaction((tx) => listWorkouts(tx, { ...page, includeDeleted }));
    return ok({ ...result, ...page });
  });
  router.on('POST', '/api/workouts', async ({ json }) => {
    const input = readWorkoutInput(await json());
    return created({ workout: await repo.transaction((tx) => createWorkout(tx, input, at())) });
  });
  router.on('GET', '/api/workouts/:id', async ({ params }) =>
    ok({ workout: await repo.transaction((tx) => getWorkout(tx, params.id)) }),
  );
  router.on('PATCH', '/api/workouts/:id', async ({ params, json }) => {
    const input = readWorkoutInput(await json());
    return ok({
      workout: await repo.transaction((tx) => patchWorkout(tx, params.id, input, at())),
    });
  });
  router.on('DELETE', '/api/workouts/:id', async ({ params }) =>
    ok({ workout: await repo.transaction((tx) => setWorkoutDeleted(tx, params.id, true, at())) }),
  );
  router.on('POST', '/api/workouts/:id/restore', async ({ params }) =>
    ok({ workout: await repo.transaction((tx) => setWorkoutDeleted(tx, params.id, false, at())) }),
  );
  router.on('POST', '/api/workouts/:id/sets', async ({ params, json }) => {
    const input = readNewSet(await json());
    return created({ set: await repo.transaction((tx) => addSet(tx, params.id, input, at())) });
  });
  router.on('POST', '/api/workouts/:id/complete', async ({ params }) =>
    ok(await repo.transaction((tx) => completeWorkout(tx, params.id, at()))),
  );

  router.on('PATCH', '/api/sets/:id', async ({ params, json }) => {
    const input = readSetPatch(await json());
    return ok({ set: await repo.transaction((tx) => patchSet(tx, params.id, input, at())) });
  });
  router.on('DELETE', '/api/sets/:id', async ({ params }) =>
    ok({ set: await repo.transaction((tx) => setSetDeleted(tx, params.id, true, at())) }),
  );
  router.on('POST', '/api/sets/:id/restore', async ({ params }) =>
    ok({ set: await repo.transaction((tx) => setSetDeleted(tx, params.id, false, at())) }),
  );

  router.on('GET', '/api/prs', async () => ok({ prs: await repo.transaction(lifetimeRecords) }));
  router.on('GET', '/api/exercises/:name/history', async ({ params, query }) => {
    const limit = queryNumber(query, 'limit', 10, { min: 1, max: 200 });
    return ok(await repo.transaction((tx) => exerciseHistory(tx, params.name, limit)));
  });

  router.on('GET', '/api/targets', async () =>
    ok({ targets: await repo.transaction((tx) => tx.listTargets()) }),
  );
  router.on('PUT', '/api/targets', async ({ headers, json }) => {
    requireLiftwright(headers, options.liftwrightApiSecret);
    const input = readTarget(await json());
    const [target] = await repo.transaction((tx) => upsertTargets(tx, [input], at()));
    return ok({ target });
  });
  router.on('POST', '/api/targets/bulk', async ({ headers, json }) => {
    requireLiftwright(headers, options.liftwrightApiSecret);
    const inputs = readTargetList(await json());
    return ok({ targets: await repo.transaction((tx) => upsertTargets(tx, inputs, at())) });
  });

  router.on('GET', '/api/outbox', async ({ query }) => {
    const status = outboxStatus(query.get('status'));
    const limit = queryNumber(query, 'limit', 50, { min: 1, max: 200 });
    return ok({ events: await repo.transaction((tx) => tx.listOutbox({ status, limit })) });
  });
  router.on('POST', '/api/outbox/dispatch', async () =>
    ok(
      await dispatchOutbox(repo, {
        webhookUrl: options.liftwrightWebhookUrl,
        webhookSecret: options.liftwrightWebhookSecret,
        fetchImpl: options.fetchImpl,
        now,
      }),
    ),
  );

  router.on(
    'POST',
    '/api/import',
    async ({ json }) => {
      const plan = parseHistory(await json());
      const result = await repo.transaction((tx) => importHistory(tx, plan, at()));
      return result.alreadyImported ? ok(result) : created(result);
    },
    IMPORT_MAX_BYTES,
  );

  return router;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response
    .writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      // The rest of an oversized upload is not worth reading.
      ...(status === 413 ? { Connection: 'close' } : {}),
    })
    .end(JSON.stringify(body));
}

/** Health stays open for the host probe; every other API call needs a signed-in viewer. */
async function guardApi(request: IncomingMessage, pathname: string): Promise<void> {
  if (pathname === '/api/health') return;
  const viewer = await requireViewer(request);
  checkRateLimit(viewer.sub);
}

/** The app as an unstarted server: the caller picks the port and closes it. */
export function createApp(options: AppOptions): Server {
  const router = buildRouter(options);

  return createServer((request, response) => {
    const respond = async () => {
      // Not `new URL(request.url, base)`: "//host/x" would be read as another host.
      const url = new URL(`http://localhost${request.url ?? '/'}`);
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await guardApi(request, url.pathname);
        const { status, body } = await router.handle(request, url);
        sendJson(response, status, body);
      } else if (options.staticDir) {
        await serveStatic(request, response, url.pathname, options.staticDir);
      } else {
        throw new HttpError(404, 'Page not found');
      }
    };
    respond().catch((error: unknown) => {
      const known = error instanceof HttpError;
      if (!known) console.error(`${request.method} ${request.url} failed:`, error);
      if (response.headersSent) response.destroy();
      else if (known) sendJson(response, error.status, { error: error.message });
      else sendJson(response, 500, { error: 'Something went wrong on the server' });
    });
  });
}
