import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, type AssignMode, type JiraDates, type Link, type MoveWhere, type Overallocation, type Snapshot, type Task, type TaskChanges, type ViewOptions, type ViewResult } from '../api';
import { CHIPS, COLUMNS, type Column, type ViewChip } from '../columns';
import { sameName, useMe } from '../me';
import { fold, ROW_H, visibleRows } from '../rows';
import { makeScale, ZOOMS } from '../scale';
import { workOf } from '../effort';
import { DAY, manDays, startOfDay, toInputDate } from '../time';
import { AssignDialog, BulkAssignDialog, LinkDialog } from './Dialogs';
import { cachedJiraDates, JIRA_KEY, loadJiraDates } from './JiraView';
import { Gantt, type DragKind, type SelectMode } from './Gantt';
import { Histogram } from './Histogram';
import { WbsTable } from './WbsTable';

interface Props {
  snapshot: Snapshot;
  version: number;
  onEdit: (uid: number, changes: TaskChanges) => Promise<boolean>;
  onAdd: (afterUid: number | null) => void;
  onDelete: (uids: number[]) => void;
  onIndent: (uids: number[], delta: 1 | -1) => void;
  onMove: (uids: number[], targetUid: number, where: MoveWhere) => void;
  onAddResource: (name: string) => Promise<unknown>;
  onAssignPeople: (uids: number[], resourceUids: number[], mode: AssignMode) => Promise<unknown>;
  onClearLeveling: () => void;
  onLevel: (resourceUid: number | null) => void;
}

/** A task's predecessors in the engine's own syntax ("3;5SS+2 days"), rebuilt from the link list. */
function predecessorsText(links: Pick<Link, 'predecessorUid' | 'type' | 'lagText'>[], byUid: Map<number, Task>) {
  return links
    .map((l) => {
      const p = byUid.get(l.predecessorUid);
      if (!p) return '';
      const lag = l.lagText?.trim();
      const type = l.type === 'FS' && !lag ? '' : l.type;
      return `${p.id}${type}${lag ? (/^[+-]/.test(lag) ? lag : `+${lag}`) : ''}`;
    })
    .filter(Boolean)
    .join(';');
}

/** view-only filter: tasks with an overallocated resource (from the overallocation report) */
const OVERALLOCATED = '@overallocated';
/** view-only filters (D-36): the tasks of the person chosen in Mi trabajo, and tasks active in a date range */
const MINE = '@mine';
const RANGE = '@range';

export function ProjectView({ snapshot, version, onEdit, onAdd, onDelete, onIndent, onMove, onAddResource, onAssignPeople, onClearLeveling, onLevel }: Props) {
  const [chip, setChip] = useState<ViewChip>('entry');
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [primary, setPrimary] = useState<number | null>(null);
  const [assignUid, setAssignUid] = useState<number | null>(null);
  const [bulkAssign, setBulkAssign] = useState<number[] | null>(null);
  // Jira's dates drawn on the Gantt (D-51): from the Jira section's last query, or asked here
  const hasJiraKeys = useMemo(() => snapshot.tasks.some((t) => JIRA_KEY.test(t.name)), [snapshot.tasks]);
  const [jiraOn, setJiraOn] = useState(() => localStorage.getItem('cadence.gantt.jira') === '1');
  const [jiraData, setJiraData] = useState<JiraDates | null>(() => cachedJiraDates(snapshot.project.id));
  const [jiraState, setJiraState] = useState<'idle' | 'loading' | { error: string }>('idle');
  const loadJira = useCallback(() => {
    setJiraState('loading');
    loadJiraDates(snapshot.project.id, snapshot.project.name, version).then(
      (d) => {
        setJiraData(d);
        setJiraState('idle');
      },
      (e) => setJiraState({ error: e instanceof Error ? e.message : String(e) }),
    );
  }, [snapshot.project.id, snapshot.project.name, version]);
  useEffect(() => {
    localStorage.setItem('cadence.gantt.jira', jiraOn ? '1' : '0');
    if (jiraOn && hasJiraKeys && !jiraData && jiraState === 'idle') loadJira();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jiraOn, hasJiraKeys]);
  const jiraMarks = useMemo(
    () => (jiraOn && jiraData ? new Map(jiraData.items.filter((i) => i.jiraEnd != null).map((i) => [i.taskUid, i])) : undefined),
    [jiraOn, jiraData],
  );
  const [linkEdit, setLinkEdit] = useState<{ pred: number; succ: number } | null>(null);
  const [zoom, setZoom] = useState(3);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelResource, setPanelResource] = useState<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const ganttRef = useRef<HTMLDivElement>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // filters and groupings: the engine's own (view.xml), plus text search and resource, which are view-only
  const [options, setOptions] = useState<ViewOptions | null>(null);
  const [filterId, setFilterId] = useState('');
  const [grouperId, setGrouperId] = useState('');
  const [search, setSearch] = useState('');
  const [resourceUid, setResourceUid] = useState<number | null>(null);
  const [viewResult, setViewResult] = useState<ViewResult | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [me] = useMe();
  const meHere = snapshot.resources.some((r) => sameName(r.name, me));
  const [range, setRange] = useState(() => {
    const p = snapshot.project;
    const at = startOfDay(p.statusDate ?? Date.now());
    const from = at >= startOfDay(p.start) && at <= p.finish ? at : startOfDay(p.start);
    return { from, to: from + 13 * DAY };
  });

  // the task's own calendar (Esfuerzo view): any base calendar of the project, or none
  const [calendarNames, setCalendarNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    api
      .calendars(snapshot.project.id)
      .then((l) => live && setCalendarNames(l.calendars.filter((c) => c.kind === 'base').map((c) => c.name)))
      .catch(() => live && setCalendarNames([]));
    return () => {
      live = false;
    };
  }, [snapshot.project.id, version]);
  const calendarColumn = useMemo<Column>(
    () => ({
      id: 'calendar',
      label: 'Calendar',
      width: 9,
      help: "The task's own calendar (for example, 24 hours or a night shift). Empty: the task follows the project's calendar and its people's.",
      render: (t) => (t.summary ? '' : t.calendarName ?? ''),
      leafOnly: true,
      editor: {
        type: 'select',
        options: [{ value: '', label: '(none: project and people)' }, ...calendarNames.map((n) => ({ value: n, label: n }))],
        get: (t) => t.calendarName ?? '',
        set: (v) => ({ calendar: v }),
      },
    }),
    [calendarNames],
  );

  useEffect(() => {
    api.viewOptions().then(setOptions).catch(() => setOptions({ filters: [], groupers: [] }));
  }, []);
  const [overalloc, setOveralloc] = useState<Overallocation | null>(null);
  const [levelRes, setLevelRes] = useState('');
  useEffect(() => {
    let live = true;
    api.overallocations(snapshot.project.id).then((o) => live && setOveralloc(o)).catch(() => live && setOveralloc(null));
    return () => {
      live = false;
    };
  }, [snapshot.project.id, version]);

  // a scenario shows where its changed tasks sat in the base plan
  const isScenario = !!snapshot.project.scenarioOf;
  const [ghost, setGhost] = useState<Map<number, { start: number; finish: number } | 'added'> | undefined>(undefined);
  useEffect(() => {
    if (!isScenario) return setGhost(undefined);
    let live = true;
    api
      .comparison(snapshot.project.id)
      .then((c) => {
        if (!live) return;
        const m = new Map<number, { start: number; finish: number } | 'added'>();
        for (const t of c.tasks) {
          if (t.uid == null || t.summary) continue;
          if (t.status === 'added') m.set(t.uid, 'added');
          else if (t.status === 'changed' && t.baseStart != null && t.baseFinish != null && (t.baseStart !== t.start || t.baseFinish !== t.finish))
            m.set(t.uid, { start: t.baseStart, finish: t.baseFinish });
        }
        setGhost(m);
      })
      .catch(() => live && setGhost(undefined));
    return () => {
      live = false;
    };
  }, [isScenario, snapshot.project.id, version]);
  const flagged = useMemo(() => new Set(overalloc?.taskUids ?? []), [overalloc]);
  const overloadedResources = useMemo(() => new Set(overalloc?.resources.map((r) => r.resourceUid) ?? []), [overalloc]);

  const engineFilter = filterId.startsWith('@') ? '' : filterId;
  useEffect(() => {
    if (!engineFilter && !grouperId) return setViewResult(null);
    let live = true;
    api.view(snapshot.project.id, engineFilter, grouperId).then((r) => live && setViewResult(r)).catch(() => live && setViewResult(null));
    return () => {
      live = false;
    };
  }, [snapshot.project.id, engineFilter, grouperId, version]);

  const rowView = useMemo(() => {
    const mine = () => {
      const uids = new Set(snapshot.resources.filter((r) => sameName(r.name, me)).map((r) => r.uid));
      return new Set(snapshot.assignments.filter((a) => uids.has(a.resourceUid)).map((a) => a.taskUid));
    };
    const inRange = () => {
      const from = Math.min(range.from, range.to), to = Math.max(range.from, range.to) + DAY;
      return new Set(snapshot.tasks.filter((t) => !t.summary && t.start < to && t.finish >= from).map((t) => t.uid));
    };
    const engine =
      filterId === OVERALLOCATED
        ? flagged
        : filterId === MINE
          ? mine()
          : filterId === RANGE
            ? inRange()
            : filterId && viewResult?.filter?.id === filterId
              ? new Set(viewResult.filter.matches)
              : null;
    const needle = fold(search.trim());
    const withResource = resourceUid == null ? null : new Set(snapshot.assignments.filter((a) => a.resourceUid === resourceUid).map((a) => a.taskUid));
    const active = engine || needle || withResource;
    return {
      match: active
        ? (t: Task) =>
            (!engine || engine.has(t.uid)) &&
            (!withResource || withResource.has(t.uid)) &&
            (!needle || fold(t.name).includes(needle) || String(t.id) === needle)
        : undefined,
      // a phase found by its own name shows too (searching an epic's key finds its phase)
      showEmptySummaries: engine && !filterId.startsWith('@') ? viewResult!.filter!.showEmptySummaries : !(engine || withResource),
      groups: grouperId && viewResult?.groups ? viewResult.groups : undefined,
      collapsedGroups,
    };
  }, [filterId, grouperId, viewResult, search, resourceUid, snapshot.assignments, snapshot.resources, snapshot.tasks, collapsedGroups, flagged, me, range]);
  const grouped = !!rowView.groups;
  const filtering = !!(filterId || grouperId || search.trim() || resourceUid != null);

  const rows = useMemo(() => visibleRows(snapshot, collapsed, chip === 'usage', rowView), [snapshot, collapsed, chip, rowView]);
  const shownTasks = useMemo(() => rows.filter((r) => r.kind === 'task' && !r.context).length, [rows]);
  // a task the engine or another section points at (opened from Mi trabajo, inserted, moved) is scrolled into view
  useEffect(() => {
    const uid = snapshot.focus?.[0];
    const el = tableRef.current;
    if (uid == null || !el) return;
    const i = rows.findIndex((r) => r.kind === 'task' && r.task.uid === uid);
    if (i < 0) return;
    const y = i * ROW_H;
    if (y < el.scrollTop || y + 2 * ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y - el.clientHeight / 3);
    // only when a new snapshot arrives: scrolling by hand must not be undone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);
  const clearView = () => {
    setFilterId('');
    setGrouperId('');
    setSearch('');
    setResourceUid(null);
  };
  const toggleGroup = (key: string) =>
    setCollapsedGroups((c) => {
      const n = new Set(c);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const scale = useMemo(
    () => makeScale(snapshot.project.start, snapshot.project.finish, ZOOMS[zoom]),
    [snapshot.project.start, snapshot.project.finish, zoom],
  );
  const hoursPerDay = snapshot.project.hoursPerDay;
  /** man-days right after the name: on a phase, those of everything it holds (D-59) */
  const manDaysColumn = useMemo<Column>(
    () => ({
      id: 'manDays',
      label: 'Man-days',
      width: 6,
      align: 'right',
      help: `Total effort in days of one person (${hoursPerDay || 8} h). On a phase, that of all its tasks. A task with nobody assigned counts as one person for as long as it lasts.`,
      render: (t) => (t.milestone && !t.workHours ? '' : manDays(t.workHours, hoursPerDay)),
    }),
    [hoursPerDay],
  );
  const columns = chip === 'effort' ? [COLUMNS.effort[0], manDaysColumn, ...COLUMNS.effort.slice(1), calendarColumn] : COLUMNS[chip];

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewport(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (panelResource == null || !snapshot.resources.some((r) => r.uid === panelResource))
      setPanelResource(snapshot.resources[0]?.uid ?? null);
  }, [snapshot.resources, panelResource]);

  // first open: scroll the Gantt to the project start
  useEffect(() => {
    if (ganttRef.current) ganttRef.current.scrollLeft = Math.max(0, scale.x(snapshot.project.start) - 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.project.id]);

  const syncTop = useCallback((top: number, from: 'table' | 'gantt') => {
    setScrollTop(top);
    const other = from === 'table' ? ganttRef.current : tableRef.current;
    if (other && Math.abs(other.scrollTop - top) > 1) other.scrollTop = top;
  }, []);

  const toggle = (uid: number) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(uid)) n.delete(uid);
      else n.add(uid);
      return n;
    });

  const byUid = useMemo(() => new Map(snapshot.tasks.map((t) => [t.uid, t])), [snapshot.tasks]);
  const selectedTask = primary == null ? null : byUid.get(primary) ?? null;
  const selected = primary; // keyboard and single-task actions follow the primary row
  const selectedOrdered = useMemo(() => snapshot.tasks.filter((t) => selection.has(t.uid)), [snapshot.tasks, selection]);
  const selectedUids = selectedOrdered.map((t) => t.uid);

  // after an action the engine says what to select (inserted or moved tasks get new uids);
  // otherwise keep the selection, minus tasks that no longer exist
  useEffect(() => {
    if (snapshot.focus?.length) {
      setSelection(new Set(snapshot.focus));
      setPrimary(snapshot.focus[0]);
      return;
    }
    setSelection((s) => {
      const kept = [...s].filter((u) => byUid.has(u));
      return kept.length === s.size ? s : new Set(kept);
    });
    setPrimary((p) => (p != null && byUid.has(p) ? p : null));
  }, [snapshot, byUid]);

  const select = (uid: number, mode: SelectMode) => {
    if (mode === 'toggle') {
      const n = new Set(selection);
      if (n.has(uid)) n.delete(uid);
      else n.add(uid);
      setSelection(n);
      setPrimary(n.has(uid) ? uid : [...n][0] ?? null);
      return;
    }
    if (mode === 'range' && primary != null) {
      const order = rows.flatMap((r) => (r.kind === 'task' ? [r.task.uid] : []));
      const a = order.indexOf(primary);
      const b = order.indexOf(uid);
      if (a >= 0 && b >= 0) {
        setSelection(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
        return;
      }
    }
    setSelection(new Set([uid]));
    setPrimary(uid);
  };

  /** Up/down among siblings: the selection must share a parent (as in the desktop outline). */
  const moveTarget = (dir: -1 | 1): { target: number; where: MoveWhere } | null => {
    if (grouped || selectedOrdered.length === 0) return null;
    const parent = selectedOrdered[0].parentUid;
    if (selectedOrdered.some((t) => t.parentUid !== parent)) return null;
    const siblings = snapshot.tasks.filter((t) => t.parentUid === parent);
    const fi = siblings.findIndex((t) => t.uid === selectedOrdered[0].uid);
    const li = siblings.findIndex((t) => t.uid === selectedOrdered[selectedOrdered.length - 1].uid);
    if (dir < 0) return fi > 0 ? { target: siblings[fi - 1].uid, where: 'before' } : null;
    return li >= 0 && li < siblings.length - 1 ? { target: siblings[li + 1].uid, where: 'after' } : null;
  };
  const moveBy = (dir: -1 | 1) => {
    const m = moveTarget(dir);
    if (m) onMove(selectedUids, m.target, m.where);
  };
  const onDropRows = (draggedUid: number, targetUid: number, where: MoveWhere) => {
    const uids = selection.has(draggedUid) ? selectedUids : [draggedUid];
    if (!uids.includes(targetUid)) onMove(uids, targetUid, where);
  };

  // links: the successor's predecessors are rewritten in the engine's syntax
  const setLinks = (succ: Task, links: Pick<Link, 'predecessorUid' | 'type' | 'lagText'>[]) =>
    onEdit(succ.uid, { predecessors: predecessorsText(links, byUid) });
  const onLink = (pred: number, succ: number) => {
    const s = byUid.get(succ);
    if (!s) return;
    if (s.predecessors.some((l) => l.predecessorUid === pred)) return setLinkEdit({ pred, succ });
    setLinks(s, [...s.predecessors, { predecessorUid: pred, type: 'FS', lagText: null }]);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      moveBy(e.key === 'ArrowUp' ? -1 : 1);
      e.preventDefault();
      return;
    }
    const idx = rows.findIndex((r) => r.kind === 'task' && r.task.uid === selected);
    const move = (d: number) => {
      for (let i = idx + d; i >= 0 && i < rows.length; i += d) {
        const r = rows[i];
        if (r.kind === 'task') {
          select(r.task.uid, e.shiftKey ? 'range' : 'single');
          const el = tableRef.current;
          if (el) {
            const y = i * 32;
            if (y < el.scrollTop) el.scrollTop = y;
            else if (y + 64 > el.scrollTop + el.clientHeight) el.scrollTop = y + 64 - el.clientHeight;
          }
          return;
        }
      }
    };
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Insert') onAdd(selected);
    else if (e.key === 'Delete' && selectedUids.length) onDelete(selectedUids);
    else if (e.key === 'Tab' && selectedUids.length && !grouped) onIndent(selectedUids, e.shiftKey ? -1 : 1);
    else if (e.key === 'ArrowLeft' && selectedTask && !collapsed.has(selectedTask.uid)) toggle(selectedTask.uid);
    else if (e.key === 'ArrowRight' && selectedTask && collapsed.has(selectedTask.uid)) toggle(selectedTask.uid);
    else return;
    e.preventDefault();
  };

  const onDrag = (t: Task, kind: DragKind, days: number) => {
    if (kind === 'move') onEdit(t.uid, { start: t.start + days * DAY });
    else onEdit(t.uid, { finish: t.finish + days * DAY });
  };

  return (
    <div className="project-view">
      <div className="toolbar">
        <div className="chips" role="tablist" aria-label="View">
          {CHIPS.map((c) => (
            <button key={c.id} role="tab" aria-selected={chip === c.id} className={`chip${chip === c.id ? ' active' : ''}`} onClick={() => setChip(c.id)} title={c.help}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="toolbar-group">
          <button className="btn" onClick={() => onAdd(selected)} title="Adds a task below the selected one (Insert key)."><Icon name="plus" /> Task</button>
          <button className="btn icon" disabled={!selectedUids.length || grouped} onClick={() => onIndent(selectedUids, -1)} title={grouped ? 'Not available while grouped' : 'Outdent: takes the task out of its phase, one level up (Shift+Tab).'} aria-label="Outdent"><Icon name="outdent" /></button>
          <button className="btn icon" disabled={!selectedUids.length || grouped} onClick={() => onIndent(selectedUids, 1)} title={grouped ? 'Not available while grouped' : 'Indent: puts the task inside the one above, which becomes a phase (summary) (Tab).'} aria-label="Indent"><Icon name="indent" /></button>
          <button className="btn icon" disabled={!moveTarget(-1)} onClick={() => moveBy(-1)} title="Move up (Alt+Shift+↑). You can also drag the row number." aria-label="Move task up"><Icon name="arrowUp" /></button>
          <button className="btn icon" disabled={!moveTarget(1)} onClick={() => moveBy(1)} title="Move down (Alt+Shift+↓)" aria-label="Move task down"><Icon name="arrowDown" /></button>
          <button
            className="btn"
            disabled={selectedUids.length > 1 ? !selectedOrdered.some((t) => !t.summary) : !selectedTask || selectedTask.summary}
            onClick={() => (selectedUids.length > 1 ? setBulkAssign(selectedUids) : selectedTask && setAssignUid(selectedTask.uid))}
            title={selectedUids.length > 1
              ? 'Adds, removes or replaces people on all the selected tasks at once. Ctrl+Z undoes it in one step.'
              : 'Chooses who does the selected task and how much of their time. With several tasks selected (Ctrl or Shift + click) it assigns them all together.'}
          >
            <Icon name="users" /> People…
          </button>
          <button className="btn" disabled={!selectedUids.length} onClick={() => onDelete(selectedUids)} title="Deletes the selected tasks (Del). Ctrl+Z undoes it."><Icon name="trash" /> Delete</button>
          {selectedUids.length > 1 && <span className="muted" role="status" title="Effort of the selected tasks together. A task inside a phase that is also selected counts once.">
              {selectedUids.length} selected · {manDays(workOf(selectedOrdered, byUid), hoursPerDay)} man-days
            </span>}
        </div>
        <div className="toolbar-group">
          <span className="muted" title="The Gantt's time scale: from days to quarters.">Scale</span>
          <button className="btn icon" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Zoom out" title="Zoom the Gantt out: more time, less detail."><Icon name="minus" /></button>
          <button className="btn icon" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Zoom in" title="Zoom the Gantt in: less time, more detail."><Icon name="plus" /></button>
          <button
            className="btn"
            title="Scrolls the Gantt to today."
            onClick={() => ganttRef.current && (ganttRef.current.scrollLeft = Math.max(0, scale.x(Date.now()) - ganttRef.current.clientWidth / 2))}
          >
            Today
          </button>
          {hasJiraKeys && (
            <button
              className={`btn${jiraOn ? ' active' : ''}`}
              aria-pressed={jiraOn}
              onClick={() => setJiraOn(!jiraOn)}
              title={typeof jiraState === 'object'
                ? `Jira could not be read: ${jiraState.error}`
                : "Draws each ticket's end date in Jira next to its bar: grey when it matches the plan, highlighted when not. Read only: the plan's dates do not change."}
            >
              <span className={`jira-dot${typeof jiraState === 'object' ? ' error' : ''}`} aria-hidden />
              {jiraState === 'loading' ? 'Jira…' : 'Jira dates'}
            </button>
          )}
          {hasJiraKeys && jiraOn && jiraState !== 'loading' && (
            <button className="btn icon" onClick={loadJira} aria-label="Ask Jira again" title="Asks Jira again for the tickets' dates."><Icon name="refresh" /></button>
          )}
        </div>
      </div>

      {chip === 'leveling' && (
        <div className="toolbar leveling-bar" role="region" aria-label="Leveling">
          <span className={overalloc?.resources.length ? 'overload-note' : 'muted'}>
            {!!overalloc?.resources.length && <Icon name="alert" />}
            {overalloc == null
              ? 'Revisando sobreasignaciones…'
              : overalloc.resources.length === 0
                ? 'Nobody is overallocated.'
                : `${overalloc.resources.length} ${overalloc.resources.length > 1 ? 'people overallocated' : 'person overallocated'} on ${overalloc.taskUids.length} task${overalloc.taskUids.length > 1 ? 's' : ''}: ${overalloc.resources.map((r) => r.name).join(', ')}.`}
          </span>
          <button className="btn" onClick={() => setFilterId(OVERALLOCATED)} disabled={!overalloc?.taskUids.length} title="Filters the table to the tasks with someone overallocated.">Show affected tasks</button>
          <span className="toolbar-group">
            <select value={levelRes} onChange={(e) => setLevelRes(e.target.value)} aria-label="People to level" title="Level the work of everyone or of one person.">
              <option value="">Everyone</option>
              {overalloc?.resources.map((r) => (
                <option key={r.resourceUid} value={r.resourceUid}>{r.name}</option>
              ))}
            </select>
            <button
              className="btn primary"
              disabled={!overalloc?.resources.length}
              onClick={() => {
                onLevel(levelRes ? Number(levelRes) : null);
                setLevelRes(''); // the chosen resource may no longer be overallocated
              }}
              title="Delays lower-priority tasks until nobody is overallocated. Ctrl+Z undoes it."
            >
              Level now
            </button>
          </span>
          <button className="btn" onClick={onClearLeveling} disabled={!snapshot.tasks.some((t) => t.levelingDelay)} title="Sets every leveling delay to zero: tasks go back to their unleveled dates.">Clear leveling</button>
          <span className="muted hint">
            Recalculates every delay: started tasks and higher-priority ones keep their place. You can also type a delay by hand («3ed» = 3 elapsed days).
          </span>
        </div>
      )}

      <div className="toolbar filter-bar" role="search" aria-label="Filter and group tasks">
        <label className="inline-field" title="Shows only some tasks (critical, milestones, in progress…). The phases that hold them are dimmed so the context is not lost.">
          <span>Filter</span>
          <select value={filterId} onChange={(e) => setFilterId(e.target.value)}>
            <option value="">All tasks</option>
            <option value={OVERALLOCATED}>With overallocated people</option>
            <option value={MINE} disabled={!meHere}>{meHere ? `My tasks (${me})` : 'My tasks (choose who you are in My work)'}</option>
            <option value={RANGE}>Active between two dates…</option>
            {options?.filters.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
        {filterId === RANGE && (
          <span className="toolbar-group" role="group" aria-label="Date range" title="Tasks under way on some day of this range (both days included).">
            <input type="date" aria-label="From" value={toInputDate(range.from)} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: Date.parse(e.target.value) }))} />
            <span className="muted small">a</span>
            <input type="date" aria-label="To" value={toInputDate(range.to)} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: Date.parse(e.target.value) }))} />
          </span>
        )}
        <label className="inline-field" title="Orders the tasks in groups (by person, by duration, critical…) instead of by their structure (WBS).">
          <span>Group</span>
          <select value={grouperId} onChange={(e) => (setGrouperId(e.target.value), setCollapsedGroups(new Set()))}>
            <option value="">No grouping (WBS)</option>
            {options?.groupers.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </label>
        <label className="inline-field" title="Shows only the tasks assigned to one person.">
          <span>Person</span>
          <select value={resourceUid ?? ''} onChange={(e) => setResourceUid(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Everyone</option>
            {snapshot.resources.map((r) => (
              <option key={r.uid} value={r.uid}>{r.name}</option>
            ))}
          </select>
        </label>
        <input
          type="search"
          className="search"
          placeholder="Find task or no.…"
          title="Finds by task name or number. Ignores case and accents."
          aria-label="Find task"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {filtering && (
          <span className="toolbar-group">
            <span className="muted" role="status">
              {shownTasks} of {snapshot.tasks.length} tasks
            </span>
            <button className="btn" onClick={clearView}>Clear filters</button>
          </span>
        )}
        {isScenario && (
          <span className="legend" title="Comparison with the base plan">
            <i className="lg ghost" /> place in the base plan <i className="lg added" /> new task
          </span>
        )}
      </div>

      <div className="split" ref={bodyRef}>
        <WbsTable
          ref={tableRef}
          rows={rows}
          columns={columns}
          selected={selection}
          primaryUid={primary}
          collapsed={collapsed}
          scrollTop={scrollTop}
          viewportHeight={viewport}
          onScroll={(top) => syncTop(top, 'table')}
          onSelect={select}
          onPickResources={(t) => setAssignUid(t.uid)}
          canDrag={!grouped}
          onDropRows={onDropRows}
          onToggle={toggle}
          onToggleGroup={toggleGroup}
          flagged={flagged}
          onEdit={onEdit}
          onKey={onKey}
        />
        <Gantt
          ref={ganttRef}
          rows={rows}
          scale={scale}
          scrollTop={scrollTop}
          viewportHeight={viewport}
          selected={selection}
          showBaseline={chip === 'baseline'}
          ghost={ghost}
          jira={jiraMarks}
          onScroll={(top, left) => {
            syncTop(top, 'gantt');
            if (histRef.current) histRef.current.scrollLeft = left;
          }}
          onSelect={select}
          onDrag={onDrag}
          onLink={onLink}
          onLinkClick={(pred, succ) => setLinkEdit({ pred, succ })}
        />
      </div>

      <section className={`panel resource-panel${panelOpen ? '' : ' closed'}`}>
        <header className="panel-head">
          <button className="btn icon" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-label="Show or hide the people panel">
            <Icon name={panelOpen ? 'chevronDown' : 'chevronRight'} />
          </button>
          <h2>People</h2>
          {panelOpen && (
            <span className="legend"><i className="lg load" /> assigned <i className="lg overload" /> overallocated <i className="lg capacity" /> capacity</span>
          )}
        </header>
        {panelOpen && (
          <div className="panel-body">
            <ul className="res-list scroll" aria-label="The plan's people">
              {snapshot.resources.length === 0 && <li className="muted">No people</li>}
              {snapshot.resources.map((r) => (
                <li key={r.uid}>
                  <button className={`res-item${r.uid === panelResource ? ' active' : ''}`} onClick={() => setPanelResource(r.uid)}>
                    <span className="avatar" aria-hidden>{(r.initials || r.name).slice(0, 2).toUpperCase()}</span>
                    <span className="ellipsis" title={r.name}>{r.name}</span>
                    {overloadedResources.has(r.uid) && <span className="overload-dot" title="Overallocated" aria-label="Overallocated" />}
                  </button>
                </li>
              ))}
            </ul>
            <div className="hist-scroll no-scrollbar" ref={histRef} aria-hidden={panelResource == null}>
              {panelResource != null && (
                <Histogram projectId={snapshot.project.id} resourceUid={panelResource} scale={scale} version={version} height={120} />
              )}
            </div>
          </div>
        )}
      </section>

      {assignUid != null && byUid.get(assignUid) && (
        <AssignDialog
          task={byUid.get(assignUid)!}
          snapshot={snapshot}
          onAddResource={onAddResource}
          onCancel={() => setAssignUid(null)}
          onSave={async (resourceNames) => {
            setAssignUid(null);
            await onEdit(assignUid, { resourceNames });
          }}
        />
      )}
      {bulkAssign && (
        <BulkAssignDialog
          tasks={snapshot.tasks.filter((t) => bulkAssign.includes(t.uid))}
          snapshot={snapshot}
          onAddResource={onAddResource}
          onCancel={() => setBulkAssign(null)}
          onSave={async (resourceUids, mode) => {
            const uids = bulkAssign;
            setBulkAssign(null);
            await onAssignPeople(uids, resourceUids, mode);
          }}
        />
      )}
      {linkEdit && byUid.get(linkEdit.pred) && byUid.get(linkEdit.succ) && (() => {
        const succ = byUid.get(linkEdit.succ)!;
        const link = succ.predecessors.find((l) => l.predecessorUid === linkEdit.pred);
        if (!link) return null;
        return (
          <LinkDialog
            predecessor={byUid.get(linkEdit.pred)!}
            successor={succ}
            link={link}
            onCancel={() => setLinkEdit(null)}
            onDelete={() => {
              setLinkEdit(null);
              setLinks(succ, succ.predecessors.filter((l) => l !== link));
            }}
            onSave={(type, lag) => {
              setLinkEdit(null);
              setLinks(succ, succ.predecessors.map((l) => (l === link ? { ...l, type, lagText: lag || null } : l)));
            }}
          />
        );
      })()}
    </div>
  );
}
