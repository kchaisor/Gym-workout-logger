import { randomUUID } from 'node:crypto';
import type { GymTx, TemplateExerciseView, TemplateRow } from './db/repository.js';
import { badRequest, notFound } from './errors.js';
import { ensureExercise } from './exercises.js';
import { nameKey } from './names.js';
import { Fields, LIMITS, requireChange } from './validate.js';

export type TemplateView = TemplateRow & { exercises: TemplateExerciseView[] };

type ExerciseInput = { exercise_name: string; default_notes: string | null | undefined };

export type TemplateInput = {
  name: string | undefined;
  sort_order: number | undefined;
  locked: boolean | undefined;
  exercises: ExerciseInput[] | undefined;
};

function readExercises(raw: unknown): ExerciseInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw badRequest('exercises must be a list');
  if (raw.length > 80) throw badRequest('exercises can list at most 80 names');
  const seen = new Set<string>();
  return raw.map((item: unknown, index) => {
    const where = `exercises[${index}]`;
    // A bare name is shorthand for { exercise_name }.
    const fields = Fields.from(typeof item === 'string' ? { exercise_name: item } : item, where);
    const exercise_name = fields.requiredText('exercise_name');
    const key = nameKey(exercise_name);
    if (seen.has(key)) throw badRequest(`${where}: ${exercise_name} is listed twice`);
    seen.add(key);
    return { exercise_name, default_notes: fields.nullableText('default_notes') };
  });
}

export function readTemplateInput(body: unknown): TemplateInput {
  const fields = Fields.from(body);
  return {
    name: fields.text('name'),
    sort_order: fields.number('sort_order', LIMITS.sortOrder),
    locked: fields.boolean('locked'),
    exercises: readExercises(fields.raw('exercises')),
  };
}

async function toViews(
  tx: GymTx,
  templates: TemplateRow[],
  includeRetired: boolean,
): Promise<TemplateView[]> {
  const exercises = await tx.listTemplateExercises(templates.map((template) => template.id));
  return templates.map((template) => ({
    ...template,
    exercises: exercises.filter(
      (item) => item.template_id === template.id && (includeRetired || !item.retired),
    ),
  }));
}

export async function listTemplates(tx: GymTx, includeRetired: boolean): Promise<TemplateView[]> {
  return toViews(tx, await tx.listTemplates(), includeRetired);
}

export async function getTemplate(
  tx: GymTx,
  id: string,
  includeRetired = false,
): Promise<TemplateView> {
  const template = await tx.getTemplate(id);
  if (!template) throw notFound('Template');
  const [view] = await toViews(tx, [template], includeRetired);
  return view;
}

/**
 * Makes the template show exactly these exercises, in this order. Dropped ones
 * are retired rather than deleted, as in v1, and come back if listed again.
 */
async function syncExercises(
  tx: GymTx,
  templateId: string,
  inputs: ExerciseInput[],
  now: string,
): Promise<void> {
  const remaining = await tx.listTemplateExercises([templateId]);
  // Prefer the active row when an exercise is present both retired and active.
  remaining.sort((a, b) => Number(a.retired) - Number(b.retired));

  for (const [sort_order, input] of inputs.entries()) {
    const exercise = await ensureExercise(tx, input.exercise_name, now);
    if (input.default_notes !== undefined) {
      await tx.setExerciseDefaultNotes(exercise.id, input.default_notes, now);
    }
    const index = remaining.findIndex((item) => item.exercise_id === exercise.id);
    if (index >= 0) {
      const [existing] = remaining.splice(index, 1);
      await tx.updateTemplateExercise(existing.id, { sort_order, retired: false });
    } else {
      await tx.insertTemplateExercise({
        id: randomUUID(),
        template_id: templateId,
        exercise_id: exercise.id,
        sort_order,
        retired: false,
        created_at: now,
      });
    }
  }
  for (const dropped of remaining) {
    await tx.updateTemplateExercise(dropped.id, { sort_order: dropped.sort_order, retired: true });
  }
}

export async function createTemplate(
  tx: GymTx,
  input: TemplateInput,
  now: string,
): Promise<TemplateView> {
  if (input.name === undefined) throw badRequest('name is required');
  const templates = await tx.listTemplates();
  if (templates.length >= 100) throw badRequest('A program can have at most 100 days');
  const last = templates.at(-1);
  const template: TemplateRow = {
    id: randomUUID(),
    name: input.name,
    sort_order: input.sort_order ?? (last ? last.sort_order + 1 : 0),
    locked: input.locked ?? false,
    created_at: now,
    updated_at: now,
  };
  await tx.insertTemplate(template);
  await syncExercises(tx, template.id, input.exercises ?? [], now);
  return getTemplate(tx, template.id);
}

/** PATCH: only the fields given change. */
export async function patchTemplate(
  tx: GymTx,
  id: string,
  input: TemplateInput,
  now: string,
): Promise<TemplateView> {
  requireChange(input, ['name', 'sort_order', 'locked', 'exercises']);
  const { exercises, ...columns } = input;
  if (!(await tx.updateTemplate(id, { ...columns, updated_at: now }))) throw notFound('Template');
  if (exercises) await syncExercises(tx, id, exercises, now);
  return getTemplate(tx, id);
}

/** PUT: the body is the whole template, so name and exercises must be there. */
export async function replaceTemplate(
  tx: GymTx,
  id: string,
  input: TemplateInput,
  now: string,
): Promise<TemplateView> {
  if (input.name === undefined || input.exercises === undefined) {
    throw badRequest('PUT needs name and exercises; use PATCH to change only some fields');
  }
  return patchTemplate(tx, id, { ...input, locked: input.locked ?? false }, now);
}

export async function deleteTemplate(tx: GymTx, id: string): Promise<void> {
  if (!(await tx.deleteTemplate(id))) throw notFound('Template');
}
