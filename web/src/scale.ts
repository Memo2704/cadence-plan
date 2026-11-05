import { addMonths, DAY, formatDayMonth, formatMonth, formatShortMonth, startOfMonth, startOfWeek } from './time';

export const ZOOMS = [2, 4, 8, 16, 32, 56]; // px per day

export interface Tick {
  x: number;
  w: number;
  label: string;
}

export interface Scale {
  t0: number;
  t1: number;
  pxPerDay: number;
  width: number;
  x: (t: number) => number;
  top: Tick[];
  bottom: Tick[];
  weekends: { x: number; w: number }[];
  /** histogram bucket size that keeps bars readable at this zoom */
  bucket: number;
}

export function makeScale(start: number, finish: number, pxPerDay: number): Scale {
  const t0 = startOfWeek(start - 7 * DAY);
  const t1 = startOfWeek(Math.max(finish, start) + 28 * DAY);
  const x = (t: number) => ((t - t0) / DAY) * pxPerDay;
  const top: Tick[] = [];
  const bottom: Tick[] = [];

  if (pxPerDay >= 24) {
    for (let w = t0; w < t1; w += 7 * DAY) top.push({ x: x(w), w: 7 * pxPerDay, label: `Semana del ${formatDayMonth(w)}` });
    for (let d = t0; d < t1; d += DAY) bottom.push({ x: x(d), w: pxPerDay, label: String(new Date(d).getUTCDate()) });
  } else if (pxPerDay >= 8) {
    for (let m = startOfMonth(t0); m < t1; m = addMonths(m, 1)) top.push(span(m, addMonths(m, 1), formatMonth(m)));
    for (let w = t0; w < t1; w += 7 * DAY) bottom.push({ x: x(w), w: 7 * pxPerDay, label: formatDayMonth(w) });
  } else {
    for (let y = new Date(t0).getUTCFullYear(); Date.UTC(y, 0, 1) < t1; y++)
      top.push(span(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1), String(y)));
    for (let m = startOfMonth(t0); m < t1; m = addMonths(m, 1)) bottom.push(span(m, addMonths(m, 1), formatShortMonth(m)));
  }

  const weekends: { x: number; w: number }[] = [];
  if (pxPerDay >= 8) for (let w = t0; w < t1; w += 7 * DAY) weekends.push({ x: x(w + 5 * DAY), w: 2 * pxPerDay });

  function span(a: number, b: number, label: string): Tick {
    const xa = Math.max(0, x(a));
    return { x: xa, w: Math.min(x(b), x(t1)) - xa, label };
  }

  return { t0, t1, pxPerDay, width: x(t1), x, top, bottom, weekends, bucket: pxPerDay >= 16 ? DAY : 7 * DAY };
}
