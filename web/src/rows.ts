import type { Assignment, Resource, Snapshot, Task } from './api';

export const ROW_H = 32;

export type Row =
  | { kind: 'task'; key: string; task: Task; hasChildren: boolean }
  | { kind: 'assignment'; key: string; task: Task; assignment: Assignment; resource: Resource | undefined };

/** Flattens the task tree into visible rows, honouring collapsed summaries. */
export function visibleRows(s: Snapshot, collapsed: Set<number>, withAssignments: boolean): Row[] {
  const parents = new Set<number>();
  for (const t of s.tasks) if (t.parentUid != null) parents.add(t.parentUid);
  const resources = new Map(s.resources.map((r) => [r.uid, r]));
  const byTask = new Map<number, Assignment[]>();
  if (withAssignments)
    for (const a of s.assignments) byTask.set(a.taskUid, [...(byTask.get(a.taskUid) ?? []), a]);

  const rows: Row[] = [];
  let hiddenBelow: number | null = null; // level under a collapsed summary
  for (const t of s.tasks) {
    if (hiddenBelow != null) {
      if (t.level > hiddenBelow) continue;
      hiddenBelow = null;
    }
    rows.push({ kind: 'task', key: `t${t.uid}`, task: t, hasChildren: parents.has(t.uid) });
    if (withAssignments)
      for (const a of byTask.get(t.uid) ?? [])
        rows.push({ kind: 'assignment', key: `a${t.uid}-${a.resourceUid}`, task: t, assignment: a, resource: resources.get(a.resourceUid) });
    if (collapsed.has(t.uid) && parents.has(t.uid)) hiddenBelow = t.level;
  }
  return rows;
}

/** Rows to render for a scroll position (fixed row height virtualisation). */
export function windowOf(total: number, scrollTop: number, height: number, overscan = 8) {
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - overscan);
  const last = Math.min(total, Math.ceil((scrollTop + height) / ROW_H) + overscan);
  return { first, last };
}
