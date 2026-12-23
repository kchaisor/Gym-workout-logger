import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { GymTx, TargetRow } from './db/repository.js';
import { badRequest, HttpError } from './errors.js';
import { cleanName, nameKey } from './names.js';
import { Fields, isRecord, LIMITS } from './validate.js';

type TargetInput = Omit<TargetRow, 'id' | 'updated_at'>;

export function readTarget(body: unknown, where?: string): TargetInput {
  const fields = Fields.from(body, where);
  const name = fields.requiredText('exercise_name');
  return {
    exercise_name: cleanName(name),
    exercise_key: nameKey(name),
    target_weight: fields.requiredNumber('target_weight', LIMITS.weight),
    target_reps: fields.requiredNumber('target_reps', LIMITS.targetReps),
    target_sets: fields.requiredNumber('target_sets', LIMITS.setNumber),
    target_rpe: fields.nullableNumber('target_rpe', LIMITS.rpe) ?? null,
    notes: fields.nullableText('notes') ?? null,
    source: fields.text('source') ?? 'liftwright',
  };
}

/** Accepts a bare list or { targets: [...] }. */
export function readTargetList(body: unknown): TargetInput[] {
  const list = isRecord(body) ? body.targets : body;
  if (!Array.isArray(list)) throw badRequest('Send a list of targets, or { "targets": [...] }');
  if (list.length > 200) throw badRequest('Send at most 200 targets at once');
  return list.map((item: unknown, index) => readTarget(item, `targets[${index}]`));
}

export async function upsertTargets(
  tx: GymTx,
  inputs: TargetInput[],
  now: string,
): Promise<TargetRow[]> {
  const saved: TargetRow[] = [];
  for (const input of inputs) {
    saved.push(await tx.upsertTarget({ id: randomUUID(), ...input, updated_at: now }));
  }
  return saved;
}

function sameSecret(given: string, expected: string): boolean {
  // Hashing first gives timingSafeEqual the equal lengths it needs.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** With no secret configured, a signed-in viewer is enough to write targets. */
export function requireLiftwright(headers: IncomingHttpHeaders, secret: string | undefined): void {
  if (!secret) return;
  const bearer = /^Bearer (.+)$/i.exec(headers.authorization ?? '')?.[1];
  const header = headers['x-liftwright-secret'];
  const given = bearer ?? (typeof header === 'string' ? header : undefined);
  if (!given || !sameSecret(given, secret)) {
    throw new HttpError(401, 'Liftwright secret missing or wrong');
  }
}
