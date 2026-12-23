/**
 * The only place the screens talk to the server. Row and result types come straight from the
 * server's own code, so the two cannot drift apart; nothing but types is imported from there.
 */
import type {
  LoggedSetRow,
  OutboxRow,
  SetRow,
  TargetRow,
  WorkoutRow,
} from './server/db/repository';
import type { ExerciseHistory, ExerciseSession } from './server/exercises';
import type { ImportResult } from './server/importer';
import type { DispatchSummary } from './server/outbox';
import type { ExerciseRecords, PersonalRecord, RecordMark } from './server/records';
import type { TemplateView } from './server/templates';
import type {
  CompletionResult,
  SessionSummary,
  WorkoutListItem,
  WorkoutView,
} from './server/workouts';

export type {
  CompletionResult,
  DispatchSummary,
  ExerciseHistory,
  ExerciseRecords,
  ExerciseSession,
  ImportResult,
  LoggedSetRow,
  OutboxRow,
  PersonalRecord,
  RecordMark,
  SessionSummary,
  SetRow,
  TargetRow,
  TemplateView,
  WorkoutListItem,
  WorkoutRow,
  WorkoutView,
};

export type SetValues = Pick<SetRow, 'weight_kg' | 'reps' | 'rpe' | 'notes'>;
export type TemplateBody = Pick<TemplateView, 'name' | 'locked'> & { exercises: string[] };
export type TargetBody = Pick<
  TargetRow,
  | 'exercise_name'
  | 'target_weight'
  | 'target_reps'
  | 'target_sets'
  | 'target_rpe'
  | 'notes'
  | 'source'
>;

/** `status` is 0 when no answer came back at all, so the request may or may not have worked. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

const TIMEOUT_MS = 15_000;
/** Years of history go up in one request. */
const IMPORT_TIMEOUT_MS = 120_000;
/** The most workouts the server returns at once. */
const MAX_PAGE = 200;

export function createApi(baseUrl = '', fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = TIMEOUT_MS,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/api${path}`, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError(0, 'No answer from the server. Check your signal and try again.');
    }
    const data = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (!data) {
      // The private app gate answers with its own web page when the sign-in has run out.
      throw new ApiError(response.status, 'Your sign-in may have run out. Reopen the app.');
    }
    if (!response.ok) {
      const message = typeof data.error === 'string' ? data.error : `Error ${response.status}`;
      throw new ApiError(response.status, message);
    }
    return data as T;
  }

  const id = encodeURIComponent;

  return {
    templates: async (includeRetired = false) =>
      (
        await request<{ templates: TemplateView[] }>(
          'GET',
          `/templates${includeRetired ? '?includeRetired=true' : ''}`,
        )
      ).templates,
    template: async (templateId: string) =>
      (await request<{ template: TemplateView }>('GET', `/templates/${id(templateId)}`)).template,
    createTemplate: async (body: TemplateBody) =>
      (await request<{ template: TemplateView }>('POST', '/templates', body)).template,
    replaceTemplate: async (templateId: string, body: TemplateBody) =>
      (await request<{ template: TemplateView }>('PUT', `/templates/${id(templateId)}`, body))
        .template,
    setTemplateLocked: async (templateId: string, locked: boolean) =>
      (
        await request<{ template: TemplateView }>('PATCH', `/templates/${id(templateId)}`, {
          locked,
        })
      ).template,
    deleteTemplate: (templateId: string) =>
      request<{ deleted: true }>('DELETE', `/templates/${id(templateId)}`),

    /** The newest `count` workouts, over as many requests as that takes. */
    workouts: async (count: number) => {
      const workouts: WorkoutListItem[] = [];
      let total = Infinity;
      while (workouts.length < Math.min(count, total)) {
        const limit = Math.min(MAX_PAGE, count - workouts.length);
        const page = await request<{ workouts: WorkoutListItem[]; total: number }>(
          'GET',
          `/workouts?limit=${limit}&offset=${workouts.length}`,
        );
        workouts.push(...page.workouts);
        total = page.workouts.length ? page.total : workouts.length;
      }
      return { workouts, total: Number.isFinite(total) ? total : 0 };
    },
    workout: async (workoutId: string) =>
      (await request<{ workout: WorkoutView }>('GET', `/workouts/${id(workoutId)}`)).workout,
    startWorkout: async (templateId: string | null) =>
      (
        await request<{ workout: WorkoutView }>(
          'POST',
          '/workouts',
          templateId ? { template_id: templateId } : {},
        )
      ).workout,
    setWorkoutDate: async (workoutId: string, workout_date: string) =>
      (
        await request<{ workout: WorkoutView }>('PATCH', `/workouts/${id(workoutId)}`, {
          workout_date,
        })
      ).workout,
    completeWorkout: (workoutId: string) =>
      request<CompletionResult>('POST', `/workouts/${id(workoutId)}/complete`),
    deleteWorkout: async (workoutId: string) =>
      (await request<{ workout: WorkoutView }>('DELETE', `/workouts/${id(workoutId)}`)).workout,
    restoreWorkout: async (workoutId: string) =>
      (await request<{ workout: WorkoutView }>('POST', `/workouts/${id(workoutId)}/restore`))
        .workout,

    addSet: async (workoutId: string, body: SetValues & Pick<SetRow, 'exercise_name'>) =>
      (await request<{ set: SetRow }>('POST', `/workouts/${id(workoutId)}/sets`, body)).set,
    updateSet: async (setId: string, body: SetValues) =>
      (await request<{ set: SetRow }>('PATCH', `/sets/${id(setId)}`, body)).set,
    deleteSet: async (setId: string) =>
      (await request<{ set: SetRow }>('DELETE', `/sets/${id(setId)}`)).set,
    restoreSet: async (setId: string) =>
      (await request<{ set: SetRow }>('POST', `/sets/${id(setId)}/restore`)).set,

    records: async () => (await request<{ prs: ExerciseRecords[] }>('GET', '/prs')).prs,
    exerciseHistory: (name: string, sessions: number) =>
      request<ExerciseHistory>('GET', `/exercises/${id(name)}/history?limit=${sessions}`),

    targets: async () => (await request<{ targets: TargetRow[] }>('GET', '/targets')).targets,
    saveTarget: async (body: TargetBody) =>
      (await request<{ target: TargetRow }>('PUT', '/targets', body)).target,

    outbox: async () => (await request<{ events: OutboxRow[] }>('GET', '/outbox')).events,
    dispatchOutbox: () => request<DispatchSummary>('POST', '/outbox/dispatch', undefined, 60_000),

    importHistory: (body: unknown) =>
      request<ImportResult>('POST', '/import', body, IMPORT_TIMEOUT_MS),
  };
}

export type Api = ReturnType<typeof createApi>;

export const api = createApi();
