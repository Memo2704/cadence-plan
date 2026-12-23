import type { Task } from './api';

/** how much of the outline the effort table shows */
export type EffortDetail = 'main' | 'sections' | 'tasks';

export interface EffortRow {
  key: string;
  name: string;
  /** null for the row that gathers the tasks outside any section */
  task: Task | null;
  section: boolean;
  depth: number;
  hours: number;
  /** work not done yet, by each task's % complete */
  left: number;
}

/**
 * The plan's work by section (D-59). Phases already carry the work of what they hold (the engine
 * rolls it up), so the total adds up the top rows only. A plan that hangs from a single phase
 * starts one level down: that phase would only repeat the total.
 */
export function effortRows(tasks: Task[], detail: EffortDetail): { rows: EffortRow[]; total: { hours: number; left: number } } {
  const children = new Map<number | null, Task[]>();
  for (const t of tasks) children.set(t.parentUid ?? null, [...(children.get(t.parentUid ?? null) ?? []), t]);
  const left = new Map<number, number>();
  const leftOf = (t: Task): number => {
    const own = t.summary ? (children.get(t.uid) ?? []).reduce((s, c) => s + leftOf(c), 0) : t.workHours * (1 - t.percentComplete);
    left.set(t.uid, own);
    return own;
  };
  const top = children.get(null) ?? [];
  const total = { hours: top.reduce((s, t) => s + t.workHours, 0), left: top.reduce((s, t) => s + leftOf(t), 0) };

  let first = top;
  while (first.length === 1 && first[0].summary && (children.get(first[0].uid) ?? []).some((c) => c.summary)) first = children.get(first[0].uid)!;
  const rows: EffortRow[] = [];
  const add = (t: Task, depth: number) =>
    rows.push({ key: String(t.uid), name: t.name, task: t, section: t.summary, depth, hours: t.workHours, left: left.get(t.uid) ?? 0 });
  const walk = (list: Task[], depth: number) => {
    for (const t of list) {
      if (!t.summary && detail !== 'tasks') continue;
      add(t, depth);
      if (t.summary && detail !== 'main') walk(children.get(t.uid) ?? [], depth + 1);
    }
  };
  walk(first, 0);
  const loose = detail === 'tasks' ? [] : first.filter((t) => !t.summary && t.workHours > 0);
  if (loose.length)
    rows.push({
      key: 'loose',
      name: loose.length === 1 ? '1 task outside any section' : `${loose.length} tasks outside any section`,
      task: null,
      section: false,
      depth: 0,
      hours: loose.reduce((s, t) => s + t.workHours, 0),
      left: loose.reduce((s, t) => s + (left.get(t.uid) ?? 0), 0),
    });
  return { rows, total };
}

/** work of several tasks together: one inside another that is also chosen counts once */
export function workOf(chosen: Task[], byUid: Map<number, Task>): number {
  const uids = new Set(chosen.map((t) => t.uid));
  return chosen.reduce((s, t) => {
    for (let p = t.parentUid; p != null; p = byUid.get(p)?.parentUid ?? null) if (uids.has(p)) return s;
    return s + t.workHours;
  }, 0);
}
