import type { Assignment, Group, Resource, Snapshot, Task } from './api';

export const ROW_H = 32;

export type Row =
  | {
      kind: 'task';
      key: string;
      task: Task;
      hasChildren: boolean;
      /** visual depth when it differs from the WBS level (grouped views) */
      indent?: number;
      /** shown only because a descendant matches the filter */
      context?: boolean;
    }
  | { kind: 'assignment'; key: string; task: Task; assignment: Assignment; resource: Resource | undefined }
  | { kind: 'group'; key: string; label: string; depth: number; count: number; start: number; finish: number; collapsed: boolean };

export interface RowView {
  /** combined filter (engine filter, search, resource); undefined = everything */
  match?: (t: Task) => boolean;
  /** engine setting: keep summaries whose own data matches even without matching children */
  showEmptySummaries: boolean;
  /** engine grouping; undefined = WBS hierarchy */
  groups?: Group[];
  collapsedGroups: Set<string>;
}

const NO_VIEW: RowView = { showEmptySummaries: true, collapsedGroups: new Set() };

/** Flattens the task tree (or the engine's groups) into visible rows. */
export function visibleRows(s: Snapshot, collapsed: Set<number>, withAssignments: boolean, view: RowView = NO_VIEW): Row[] {
  const resources = new Map(s.resources.map((r) => [r.uid, r]));
  const byTask = new Map<number, Assignment[]>();
  if (withAssignments) for (const a of s.assignments) byTask.set(a.taskUid, [...(byTask.get(a.taskUid) ?? []), a]);
  const pushAssignments = (rows: Row[], t: Task) => {
    if (withAssignments)
      for (const a of byTask.get(t.uid) ?? [])
        rows.push({ kind: 'assignment', key: `a${t.uid}-${a.resourceUid}`, task: t, assignment: a, resource: resources.get(a.resourceUid) });
  };
  return view.groups ? groupedRows(s, view, pushAssignments) : treeRows(s, collapsed, view, pushAssignments);
}

function treeRows(s: Snapshot, collapsed: Set<number>, view: RowView, pushAssignments: (rows: Row[], t: Task) => void): Row[] {
  const parents = new Set<number>();
  for (const t of s.tasks) if (t.parentUid != null) parents.add(t.parentUid);

  // with a filter: keep matches, plus their ancestors as context (the desktop keeps the hierarchy)
  let keep: Set<number> | null = null;
  const self = new Set<number>();
  if (view.match) {
    keep = new Set();
    const byUid = new Map(s.tasks.map((t) => [t.uid, t]));
    for (const t of s.tasks) {
      if (!view.match(t) || (t.summary && !view.showEmptySummaries)) continue;
      self.add(t.uid);
      for (let u: number | null = t.uid; u != null && !keep.has(u); u = byUid.get(u)?.parentUid ?? null) keep.add(u);
    }
  }

  const rows: Row[] = [];
  let hiddenBelow: number | null = null; // level under a collapsed summary
  for (const t of s.tasks) {
    if (hiddenBelow != null) {
      if (t.level > hiddenBelow) continue;
      hiddenBelow = null;
    }
    if (keep && !keep.has(t.uid)) continue;
    rows.push({ kind: 'task', key: `t${t.uid}`, task: t, hasChildren: parents.has(t.uid), context: keep ? !self.has(t.uid) : false });
    pushAssignments(rows, t);
    if (collapsed.has(t.uid) && parents.has(t.uid)) hiddenBelow = t.level;
  }
  return rows;
}

function groupedRows(s: Snapshot, view: RowView, pushAssignments: (rows: Row[], t: Task) => void): Row[] {
  const byUid = new Map(s.tasks.map((t) => [t.uid, t]));
  const groups = view.groups!.map((g) => ({ path: g.path, tasks: g.taskUids.map((u) => byUid.get(u)!).filter((t) => t && (!view.match || view.match(t))) }))
    .filter((g) => g.tasks.length > 0);

  // totals per header prefix, for counts and the Gantt band
  const stats = new Map<string, { count: number; start: number; finish: number }>();
  for (const g of groups)
    for (let d = 1; d <= g.path.length; d++) {
      const k = keyOf(g.path, d);
      const st = stats.get(k) ?? { count: 0, start: Infinity, finish: -Infinity };
      for (const t of g.tasks) {
        st.count++;
        st.start = Math.min(st.start, t.start);
        st.finish = Math.max(st.finish, t.finish);
      }
      stats.set(k, st);
    }

  const rows: Row[] = [];
  let prev: string[] = [];
  for (const g of groups) {
    let hidden = false;
    for (let d = 1; d <= g.path.length; d++) {
      const k = keyOf(g.path, d);
      const isNew = prev.length < d || keyOf(prev, d) !== k;
      if (isNew && !hidden) {
        const st = stats.get(k)!;
        rows.push({ kind: 'group', key: k, label: g.path[d - 1], depth: d - 1, count: st.count, start: st.start, finish: st.finish, collapsed: view.collapsedGroups.has(k) });
      }
      if (view.collapsedGroups.has(k)) hidden = true;
    }
    prev = g.path;
    if (hidden) continue;
    for (const t of g.tasks) {
      rows.push({ kind: 'task', key: `t${t.uid}`, task: t, hasChildren: false, indent: g.path.length });
      pushAssignments(rows, t);
    }
  }
  return rows;
}

const keyOf = (path: string[], depth: number) => 'g:' + path.slice(0, depth).join('\u0001');

/** Case- and accent-insensitive text for search. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Rows to render for a scroll position (fixed row height virtualisation). */
export function windowOf(total: number, scrollTop: number, height: number, overscan = 8) {
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - overscan);
  const last = Math.min(total, Math.ceil((scrollTop + height) / ROW_H) + overscan);
  return { first, last };
}
