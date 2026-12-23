# Gym Workout Logger v2

v1 keeps everything in one phone's browser storage. v2 moves workouts to a private server with a
Postgres database, so that:

1. Workouts survive a lost phone or cleared browser.
2. **Liftwright** (Kelvin's coaching bot) hears about every finished workout, exactly as logged.
3. Liftwright can send back **targets** (weight, reps, sets) that pre-fill the next session.
4. All v1 history comes across once, without duplicates.
5. Deleting a set or workout can always be undone.

Run 1 built the server. Run 2 replaced the v1 screens with the ones under [Screens](#screens), which
keep every workout on the server and nothing but small settings on the phone.

## How it runs

One Node process (`src/server/index.ts`) serves the API under `/api` and the built frontend under
`/Gym-workout-logger/` (`/` redirects there). It applies new database migrations on start and sends
queued Liftwright events every 30 seconds.

It is published as a private Grok Bot app described by `cursor-app.json`. The app's private gate is
the sign-in; the server checks the signed-in viewer on every API route except `GET /api/health`.

| Environment variable | Needed | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | In production | Postgres connection. Without it, data lives in memory for local use; with `NODE_ENV=production` the server refuses to start instead |
| `PORT` | No (3000) | Port to listen on |
| `LIFTWRIGHT_WEBHOOK_URL` | For delivery | Where finished workouts are sent. Events wait in the queue while it is unset |
| `LIFTWRIGHT_WEBHOOK_SECRET` | For delivery | Signs each event. Events wait in the queue while it is unset |
| `LIFTWRIGHT_API_SECRET` | Optional | When set, writing targets requires it |

## Data model

Defined in `db/migrations/`. Two repositories implement one interface
(`src/server/db/repository.ts`): Postgres for real use, memory for tests and local development. All
access goes through `transaction(work)`: every write in it is kept, or none are.

| Table | Holds |
| --- | --- |
| `exercises` | One row per lift, unique by name ignoring case and spacing (`name_key`) |
| `workout_templates` | Training days such as "Push" |
| `template_exercises` | A day's exercises in order. `retired` hides one without losing it |
| `workouts` | Sessions. `completed_at` null means under way; `deleted_at` set means deleted |
| `workout_sets` | Sets, numbered from 1 per exercise. `deleted_at` as above |
| `progression_targets` | Liftwright's current target per exercise |
| `webhook_outbox` | Events for Liftwright and how their delivery is going |
| `import_runs` | Which v1 files have been imported, by content hash |

Weights are kilograms. Timestamps are UTC ISO strings. `workout_date` is a plain calendar day, and
when the client leaves it out the server uses the day in Melbourne.

## API

JSON in and out. Database rows keep their column names (`weight_kg`); fields describing the result of
an operation are camelCase (`alreadyCompleted`). Errors are `{ "error": "message" }` with status 400
(bad input), 401 (Liftwright secret), 404, 405, 413 (too large) or 500.

| Request | Returns |
| --- | --- |
| `GET /api/health` | `{ ok, storage, timestamp }`, after checking the database answers |
| `GET /api/templates` | `{ templates }`, each with ordered `exercises` |
| `POST /api/templates` | 201 `{ template }` |
| `GET /api/templates/:id` | `{ template }` |
| `PATCH /api/templates/:id` | `{ template }`; only the fields sent change |
| `PUT /api/templates/:id` | `{ template }`; needs `name` and `exercises` |
| `DELETE /api/templates/:id` | `{ deleted, id }`. Permanent, but its workouts stay |
| `GET /api/workouts` | `{ workouts, total, limit, offset }`, newest first, each with `totals` |
| `POST /api/workouts` | 201 `{ workout }` |
| `GET /api/workouts/:id` | `{ workout }` with `totals` and `sets` |
| `PATCH /api/workouts/:id` | `{ workout }` |
| `DELETE /api/workouts/:id` | `{ workout }`, soft-deleted |
| `POST /api/workouts/:id/restore` | `{ workout }` |
| `POST /api/workouts/:id/sets` | 201 `{ set }` |
| `POST /api/workouts/:id/complete` | `{ alreadyCompleted, workout, summary, event }` |
| `PATCH /api/sets/:id` | `{ set }` |
| `DELETE /api/sets/:id` | `{ set }`, soft-deleted |
| `POST /api/sets/:id/restore` | `{ set }` |
| `GET /api/prs` | `{ prs }`, one entry per exercise |
| `GET /api/exercises/:name/history` | `{ exercise_name, sessions, recent_sets, records, target }` |
| `GET /api/targets` | `{ targets }` |
| `PUT /api/targets` | `{ target }` |
| `POST /api/targets/bulk` | `{ targets }`; all saved or none |
| `GET /api/outbox` | `{ events }`, newest first |
| `POST /api/outbox/dispatch` | `{ skipped, attempted, delivered, retrying, failed }` or `{ skipped, reason }` |
| `POST /api/import` | 201, or 200 if already imported (see below) |

**Bodies**

- Template: `name`, `sort_order`, `locked`, `exercises`. Each exercise is a name, or
  `{ exercise_name, default_notes }`. The list is the whole day in order: exercises left out are
  retired, and come back if listed again. `locked` is stored for the screens to act on; as in v1, it
  does not block a swap.
- Workout: `name`, `template_id`, `workout_date`, `started_at`, `notes`. All optional.
- New set: `exercise_name`, `weight_kg`, `reps`; optional `set_number`, `rpe` (1 to 10), `notes`.
  Unknown exercises are created. `set_number` defaults to the next one for that exercise.
- Target: `exercise_name`, `target_weight`, `target_reps`, `target_sets`; optional `target_rpe`,
  `notes`, `source` (default `liftwright`).

**Query options**: `includeRetired=true` on templates; `limit` (1 to 200, default 50), `offset` and
`includeDeleted=true` on workouts; `limit` in sessions (default 10) on history; `status` and `limit`
on outbox.

### Delete and undo

Deleting sets `deleted_at`; restoring clears it. Both are safe to repeat. Deleted sets, and all sets of
a deleted workout, disappear from workouts, totals, history and personal records until restored.
Restoring a workout does not bring back sets that were deleted one by one. Editing or completing
something deleted answers 404.

### Personal records

Tracked per exercise: heaviest **weight** (then most reps at it), best **estimated one-rep max** (Epley:
`weight × (1 + reps / 30)`, or the weight itself for a single) and best **set volume** (weight × reps).
On an exact tie the earliest set keeps the record. Sets with 0 reps never count. Sets in unfinished
workouts do count.

A finished workout's `personal_records` lists what strictly beat every set in all other workouts.
`previous_value` is null the first time an exercise is logged.

## Liftwright protocol

### Finished workouts (app to Liftwright)

Completing a workout writes `completed_at` and a `webhook_outbox` row in the same transaction, so
neither can exist without the other. Completing it again changes nothing and returns the original
summary. The event is a snapshot: later edits to the workout do not send another.

```
POST <LIFTWRIGHT_WEBHOOK_URL>
Content-Type: application/json
Idempotency-Key: workout.completed:<workout id>
X-GymLogger-Event: workout.completed
X-GymLogger-Signature: sha256=<HMAC-SHA256 of the raw body, hex>
```

```jsonc
{
  "version": 1,
  "event": "workout.completed",
  "recipient": "@Liftwright",
  "idempotency_key": "workout.completed:…",
  "occurred_at": "2026-12-01T09:00:00.000Z",
  "workout": { "id", "name", "template_id", "workout_date", "started_at", "completed_at", "notes" },
  "sets": [{ "id", "exercise_name", "set_number", "weight_kg", "reps", "rpe", "notes" }],
  "summary": {
    "totals": { "set_count", "exercise_count", "total_reps", "total_volume_kg" },
    "exercises": [{ "exercise_name", "set_count", "total_reps", "total_volume_kg",
                    "top_set": { "weight_kg", "reps" }, "best_estimated_1rm" }],
    "personal_records": [{ "exercise_name", "type", "value", "previous_value",
                           "weight_kg", "reps", "set_id" }]
  }
}
```

`type` is `weight`, `estimated_1rm` or `set_volume`.

What Liftwright must do: check the signature against the raw body, answer 2xx once the event is safely
stored, and ignore an `Idempotency-Key` it has already handled. Delivery is at-least-once, so a crash
at the wrong moment can send an event twice.

Any other answer (including a redirect), or none within 10 seconds, is a failure. Retries wait 30 s,
then 60 s, doubling each time. After 8 failures, about an hour in total, the row becomes `failed` and
is not sent again automatically. It stays visible at `GET /api/outbox?status=failed`.

The guarantees above are modelled in `specs/GymOutbox.tla`. `stateMachine.test.ts` takes every step of
that model with the real code.

### Targets (Liftwright to app)

`PUT /api/targets` or `POST /api/targets/bulk` replaces the target for each named exercise. When
`LIFTWRIGHT_API_SECRET` is set, both need `Authorization: Bearer <secret>` or
`X-Liftwright-Secret: <secret>`.

## Importing v1 history

`POST /api/import` accepts either v1 shape as the request body:

- A backup file, `gym-backup-YYYY-MM-DD.json` (`BackupPayload`, `version: 1`).
- The raw app state from IndexedDB (`GymState`, no `version`), as in
  `scripts/fixtures/hybrid-demo-state.json`.

It returns `{ alreadyImported, importRun, importedWorkouts, importedSets, warnings }`.

| v1 | v2 |
| --- | --- |
| `categories` | `workout_templates`, locked if the program was |
| `programExercises` | `exercises` and `template_exercises`, keeping `retired` |
| `sessions` | `workouts`, linked to a template when all their sets came from one |
| `setEntries` | `workout_sets`, renumbered from 1 per exercise |
| `exerciseNotes` | `notes` on that exercise's first set that day, or on the workout if it had no sets |

- **Finished or not:** `endedAt` becomes `completed_at`. A workout never ended in v1 is closed at its
  last set, unless it is the latest one, which stays open.
- **No duplicates:** the file's `source_hash` covers workout history only, not export time or
  preferences, so both shapes of the same history match. A repeat import writes nothing.
- **Overlapping exports:** rows keep their v1 ids. A later export adds only rows that are new and never
  overwrites changes made in v2.
- **Nothing hidden:** rows that cannot be carried over, such as a set whose workout is missing, are
  listed in `warnings`. A file that is not a valid export is refused whole.
- **No events:** imported workouts are not sent to Liftwright. A workout imported while still open is
  sent when it is completed.
- **Not imported:** `prefs` and `logDraft`, which are settings for one phone.
- **Moving over:** v1 lives at another web address, so v2 cannot read its storage. Export a backup in
  v1's Settings and import that file under Settings in v2. Do this before v2 is published at v1's
  address: the v1 screens, and with them the export button, are gone once it is.

## Screens

React in `src/`, built for an iPhone at 390 × 844 and dark only. `src/api.ts` is the one place that
calls the server. It takes its types from the server's own code. The only server code the screens run is
`src/server/names.ts`, so both sides agree on when two names are the same exercise.

| Tab | Does |
| --- | --- |
| Workout | Start from a template or blank, or carry on with the open workout; log, correct and delete sets; finish |
| Progress | Past workouts with their sets, and personal records with each exercise's sessions |
| Program | Training days: start, create, edit, reorder, lock, delete |
| Settings | Rest timer, Liftwright targets, Liftwright sync, v1 import |

### Logging

- **Open workout:** the Workout tab opens the newest workout with no `completed_at`. Starting another
  while one is open asks first.
- **Exercises shown:** the template's, then others already logged, then ones just picked. A picked
  exercise with no sets yet is remembered on the phone only.
- **Suggested set:** the set just logged today; else the Liftwright target; else the first set of the
  last session. Anything typed wins until the set is logged. **Apply target** replaces what is typed.
- **Set numbers:** after a delete and undo two sets can share a `set_number`, so the screens show the
  position in the list.
- **Signal:** each set is saved to the server as it is logged; there is no offline queue. With no
  answer within 15 seconds the form keeps its values and says to check the list first, because
  sending a set twice makes two sets. Queuing offline would need `POST` to accept an id chosen by the
  phone.
- **Finishing:** shows `summary` from the complete response. A finished workout cannot be reopened. A
  workout with no sets offers Discard instead, so Liftwright is not sent an empty one.

### Rest timer

Presets of 60, 90, 120 and 180 seconds, with −15 s, +15 s and Skip. It starts when a set is logged or,
with that switched off in Settings, offers to. Picking a preset makes it the usual rest. It lives on
the phone, survives a reload and never covers the form. It makes no sound.

### Delete and undo

Swiping a row left reveals Delete; swiping past 60% of its width deletes at once. Every row can also be
deleted with an ordinary button. The server is told straight away, and the toast offers Undo for
6 seconds. Only the latest delete can be undone from the toast.

### Program

A locked day must be unlocked before it can be edited, but can always be started. Deleting a day is
permanent, so it asks first.

### Liftwright

- **Dispatch / Retry now** sends what is due. It does not hurry an event waiting for its next retry, or
  revive one that has `failed`.
- Targets saved by hand have `source` `manual`. When `LIFTWRIGHT_API_SECRET` is set the screens cannot
  save targets, because the phone is never given the secret.

### Conventions

- Touch targets are at least 44 × 44 points and nothing scrolls sideways.
- Weight and RPE fields use the decimal keypad and accept a comma; reps uses the number keypad. Text
  fields are at least 16px, or Safari zooms in on them.
- Lime marks the main action, targets and good news. Red is only for deleting and errors.
- The service worker keeps the app itself for offline opening. It never stores or answers `/api`.

`npm run audit:iphone` (after `npm run build`) drives all of this in a phone-sized browser against a
throwaway server and fails on small touch targets, sideways scrolling or page errors.

For local development run `npm run dev:server` and `npm run dev`; Vite forwards `/api`.
