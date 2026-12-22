-- Gym Workout Logger v2: initial schema.
--
-- Ids are TEXT because v1 history keeps its own ids on import, which is what
-- lets a later, overlapping export add only the rows that are missing.
-- *_key columns hold the normalised (trimmed, single-spaced, lower-cased)
-- exercise name computed by src/server/names.ts, so case-insensitive matching
-- does not depend on the database locale.

CREATE TABLE exercises (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  name_key      TEXT NOT NULL UNIQUE,
  default_notes TEXT,
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL
);

CREATE TABLE workout_templates (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  locked     BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE template_exercises (
  id          TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES workout_templates (id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises (id),
  sort_order  INTEGER NOT NULL,
  retired     BOOLEAN NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX template_exercises_template_idx ON template_exercises (template_id, sort_order);

CREATE TABLE workouts (
  id           TEXT PRIMARY KEY,
  template_id  TEXT REFERENCES workout_templates (id) ON DELETE SET NULL,
  name         TEXT NOT NULL,
  workout_date DATE NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  notes        TEXT,
  deleted_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX workouts_recent_idx ON workouts (workout_date DESC, started_at DESC);

CREATE TABLE workout_sets (
  id            TEXT PRIMARY KEY,
  workout_id    TEXT NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
  exercise_name TEXT NOT NULL,
  exercise_key  TEXT NOT NULL,
  exercise_id   TEXT REFERENCES exercises (id) ON DELETE SET NULL,
  set_number    INTEGER NOT NULL CHECK (set_number >= 1),
  weight_kg     DOUBLE PRECISION NOT NULL CHECK (weight_kg >= 0),
  reps          INTEGER NOT NULL CHECK (reps >= 0),
  rpe           DOUBLE PRECISION CHECK (rpe BETWEEN 1 AND 10),
  notes         TEXT,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX workout_sets_workout_idx ON workout_sets (workout_id, set_number) WHERE deleted_at IS NULL;
CREATE INDEX workout_sets_exercise_idx ON workout_sets (exercise_key) WHERE deleted_at IS NULL;

CREATE TABLE progression_targets (
  id            TEXT PRIMARY KEY,
  exercise_name TEXT NOT NULL,
  exercise_key  TEXT NOT NULL UNIQUE,
  target_weight DOUBLE PRECISION NOT NULL CHECK (target_weight >= 0),
  target_reps   INTEGER NOT NULL CHECK (target_reps >= 1),
  target_sets   INTEGER NOT NULL CHECK (target_sets >= 1),
  target_rpe    DOUBLE PRECISION CHECK (target_rpe BETWEEN 1 AND 10),
  notes         TEXT,
  source        TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL
);

CREATE TABLE webhook_outbox (
  id              TEXT PRIMARY KEY,
  event_type      TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json    JSONB NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts        INTEGER NOT NULL CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL,
  last_error      TEXT,
  delivered_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL,
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL))
);

CREATE INDEX webhook_outbox_due_idx ON webhook_outbox (next_attempt_at) WHERE status = 'pending';

CREATE TABLE import_runs (
  id                TEXT PRIMARY KEY,
  source_hash       TEXT NOT NULL UNIQUE,
  imported_workouts INTEGER NOT NULL,
  imported_sets     INTEGER NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL
);
