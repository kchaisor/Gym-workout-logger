/** Display form of an exercise name: trimmed, single-spaced. */
export function cleanName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** Matching key, so "Bench  press" and "bench Press" are the same lift. */
export function nameKey(name: string): string {
  return cleanName(name).toLowerCase();
}
