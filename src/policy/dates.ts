// Pure calendar helpers. Dates are 'YYYY-MM-DD' strings in India Standard Time,
// the zone of the ticket data. Nothing here reads the system clock.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export type DateStr = string;

function toUtcMs(d: DateStr): number {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, day);
}

function fromUtcMs(ms: number): DateStr {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Calendar date in IST for an ISO timestamp (or a date-only string, returned unchanged). */
export function toISTDate(value: string | Date): DateStr {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = (value instanceof Date ? value : new Date(value)).getTime();
  if (Number.isNaN(ms)) throw new Error('Invalid date');
  return fromUtcMs(ms + IST_OFFSET_MS);
}

export function addDays(d: DateStr, n: number): DateStr {
  return fromUtcMs(toUtcMs(d) + n * DAY_MS);
}

/** Adds calendar months, clamping to the month end (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: DateStr, n: number): DateStr {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = idx % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return fromUtcMs(Date.UTC(ny, nm, Math.min(day, last)));
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: DateStr, b: DateStr): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

export function isWeekday(d: DateStr): boolean {
  const dow = new Date(toUtcMs(d)).getUTCDay();
  return dow !== 0 && dow !== 6;
}

/** First weekday strictly after d. */
export function nextBusinessDay(d: DateStr): DateStr {
  let cur = addDays(d, 1);
  while (!isWeekday(cur)) cur = addDays(cur, 1);
  return cur;
}

/** Weekdays strictly between a and b (both ends excluded). No holiday calendar exists in the data. */
export function businessDaysBetween(a: DateStr, b: DateStr): number {
  let count = 0;
  for (let cur = addDays(a, 1); cur < b; cur = addDays(cur, 1)) {
    if (isWeekday(cur)) count++;
  }
  return count;
}
