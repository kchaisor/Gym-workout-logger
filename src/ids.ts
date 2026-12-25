export function nowIso(): string {
  return new Date().toISOString();
}

export function createId(): string {
  return crypto.randomUUID();
}

export function formatSet(weight: number, reps: number): string {
  if (weight === 0) return `${reps} rep${reps === 1 ? '' : 's'}`;
  return `${trimNum(weight)} kg × ${reps}`;
}

export function trimNum(n: number): string {
  return String(n);
}
