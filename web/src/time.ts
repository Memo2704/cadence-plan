// The engine stores working times as GMT wall-clock values, so every date is shown in UTC.

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

const fmtDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: '2-digit' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' });
const fmtShortMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short' });
const fmtDayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

export const formatDate = (t: number | null | undefined) => (t ? fmtDate.format(t) : '');
export const formatMonth = (t: number) => fmtMonth.format(t);
export const formatShortMonth = (t: number) => fmtShortMonth.format(t);
export const formatDayMonth = (t: number) => fmtDayMonth.format(t);

export const startOfDay = (t: number) => Math.floor(t / DAY) * DAY;

/** Monday 00:00 UTC of the week containing t. */
export function startOfWeek(t: number) {
  const d = startOfDay(t);
  const dow = (new Date(d).getUTCDay() + 6) % 7;
  return d - dow * DAY;
}

export function startOfMonth(t: number) {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function addMonths(t: number, n: number) {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
}

/** yyyy-mm-dd for <input type="date">. */
export const toInputDate = (t: number | null) => (t ? new Date(t).toISOString().slice(0, 10) : '');

/** Replaces the calendar day of `original` keeping its time of day (the engine's working hour). */
export function withDay(original: number, inputDate: string) {
  const [y, m, d] = inputDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d) + (original - startOfDay(original));
}

export const hours = (h: number) => `${(Math.round(h * 10) / 10).toLocaleString('en-GB')} h`;
/** work as man-days of the plan's working day: «12.5» */
export const manDays = (h: number, hoursPerDay: number) => (Math.round((h / (hoursPerDay || 8)) * 10) / 10).toLocaleString('en-GB');
export const money = (v: number) =>
  v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const percent = (v: number) => `${Math.round(v * 100)} %`;
