const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day (YYYY-MM-DD) as text, without the shift that parsing it as UTC would cause. */
export function formatDateKey(
  dateKey: string,
  options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' },
): string {
  const match = DATE_KEY.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString('en-AU', options);
}

/** Adds the year once a day is not in the current one. */
export function formatPastDate(dateKey: string, now = new Date()): string {
  const sameYear = dateKey.startsWith(`${now.getFullYear()}-`);
  return formatDateKey(dateKey, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString('en-AU', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Minutes since the workout began, or null when that says nothing useful (resumed days later). */
export function minutesUnderWay(startedAt: string, nowMs = Date.now()): number | null {
  const minutes = Math.floor((nowMs - Date.parse(startedAt)) / 60_000);
  return minutes >= 0 && minutes < 6 * 60 ? minutes : null;
}
