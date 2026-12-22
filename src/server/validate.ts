import { isDateKey, toInstant } from './dates.js';
import { badRequest } from './errors.js';

type NumberRule = { min: number; max: number; integer?: boolean };

export const LIMITS = {
  weight: { min: 0, max: 10_000 },
  reps: { min: 0, max: 10_000, integer: true },
  targetReps: { min: 1, max: 10_000, integer: true },
  setNumber: { min: 1, max: 1_000, integer: true },
  rpe: { min: 1, max: 10 },
  sortOrder: { min: 0, max: 1_000_000, integer: true },
} satisfies Record<string, NumberRule>;

const MAX_TEXT = 5_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads typed fields out of a JSON body. The plain readers return undefined
 * when the field is absent, so PATCH can tell "leave alone" from "clear" (null).
 */
export class Fields {
  private constructor(
    private readonly record: Record<string, unknown>,
    private readonly where: string,
  ) {}

  static from(value: unknown, where = 'Request body'): Fields {
    if (!isRecord(value)) throw badRequest(`${where} must be a JSON object`);
    return new Fields(value, where);
  }

  private fail(field: string, expected: string): never {
    throw badRequest(`${this.where}: ${field} must be ${expected}`);
  }

  /** The value itself, for fields with their own shape such as lists. */
  raw(field: string): unknown {
    return this.record[field];
  }

  text(field: string): string | undefined {
    const value = this.record[field];
    if (value === undefined) return undefined;
    // Postgres cannot store NUL characters in text.
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
      this.fail(field, 'non-empty text');
    }
    if (value.length > MAX_TEXT) this.fail(field, `at most ${MAX_TEXT} characters`);
    return value.trim();
  }

  requiredText(field: string): string {
    return this.text(field) ?? this.fail(field, 'non-empty text');
  }

  /** Blank text and null both mean "no value". */
  nullableText(field: string): string | null | undefined {
    const value = this.record[field];
    if (value === null || (typeof value === 'string' && !value.trim())) return null;
    return this.text(field);
  }

  number(field: string, rule: NumberRule): number | undefined {
    const value = this.record[field];
    if (value === undefined) return undefined;
    const valid =
      typeof value === 'number' &&
      value >= rule.min &&
      value <= rule.max &&
      (!rule.integer || Number.isInteger(value));
    if (!valid) {
      this.fail(
        field,
        `a ${rule.integer ? 'whole ' : ''}number from ${rule.min} to ${rule.max}`,
      );
    }
    return value as number;
  }

  requiredNumber(field: string, rule: NumberRule): number {
    return this.number(field, rule) ?? this.fail(field, 'provided');
  }

  nullableNumber(field: string, rule: NumberRule): number | null | undefined {
    return this.record[field] === null ? null : this.number(field, rule);
  }

  boolean(field: string): boolean | undefined {
    const value = this.record[field];
    if (value === undefined || typeof value === 'boolean') return value;
    return this.fail(field, 'true or false');
  }

  dateKey(field: string): string | undefined {
    const value = this.record[field];
    if (value === undefined || isDateKey(value)) return value;
    return this.fail(field, 'a real date as YYYY-MM-DD');
  }

  instant(field: string): string | undefined {
    const value = this.record[field];
    if (value === undefined) return undefined;
    return toInstant(value) ?? this.fail(field, 'an ISO timestamp');
  }
}

/** Stops a PATCH with a misspelt field from looking like it worked. */
export function requireChange(patch: object, accepted: string[]): void {
  if (Object.values(patch).every((value) => value === undefined)) {
    throw badRequest(`Nothing to update. Accepted fields: ${accepted.join(', ')}`);
  }
}

export function queryNumber(
  query: URLSearchParams,
  field: string,
  fallback: number,
  rule: { min: number; max: number },
): number {
  const raw = query.get(field);
  if (raw === null) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!(value >= rule.min && value <= rule.max)) {
    throw badRequest(`${field} must be a whole number from ${rule.min} to ${rule.max}`);
  }
  return value;
}
