import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, type Link, type MoveWhere, type Overallocation, type Snapshot, type Task, type TaskChanges, type ViewOptions, type ViewResult } from '../api';
import { CHIPS, COLUMNS, type Column, type ViewChip } from '../columns';
import { sameName, useMe } from '../me';
import { fold, ROW_H, visibleRows } from '../rows';
import { makeScale, ZOOMS } from '../scale';
import { DAY, startOfDay, toInputDate } from '../time';
import { AssignDialog, LinkDialog } from './Dialogs';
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

export function ProjectView({ snapshot, version, onEdit, onAdd, onDelete, onIndent, onMove, onAddResource, onClearLeveling, onLevel }: Props) {
  const [chip, setChip] = useState<ViewChip>('entry');
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [primary, setPrimary] = useState<number | null>(null);
  const [assignUid, setAssignUid] = useState<number | null>(null);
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
      label: 'Calendario',
      width: 9,
      help: 'Calendario propio de la tarea (por ejemplo, 24 horas o turno de noche). Vacío: la tarea sigue el calendario del proyecto y el de sus recursos.',
      render: (t) => (t.summary ? '' : t.calendarName ?? ''),
      leafOnly: true,
      editor: {
        type: 'select',
        options: [{ value: '', label: '(ninguno: proyecto y recursos)' }, ...calendarNames.map((n) => ({ value: n, label: n }))],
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
  const columns = chip === 'effort' ? [...COLUMNS.effort, calendarColumn] : COLUMNS[chip];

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
        <div className="chips" role="tablist" aria-label="Vista">
          {CHIPS.map((c) => (
            <button key={c.id} role="tab" aria-selected={chip === c.id} className={`chip${chip === c.id ? ' active' : ''}`} onClick={() => setChip(c.id)} title={c.help}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="toolbar-group">
          <button className="btn" onClick={() => onAdd(selected)} title="Añade una tarea debajo de la seleccionada (tecla Insert)."><Icon name="plus" /> Tarea</button>
          <button className="btn icon" disabled={!selectedUids.length || grouped} onClick={() => onIndent(selectedUids, -1)} title={grouped ? 'No disponible con agrupación' : 'Reducir sangría: saca la tarea de su fase y la sube un nivel (Mayús+Tab).'} aria-label="Reducir sangría"><Icon name="outdent" /></button>
          <button className="btn icon" disabled={!selectedUids.length || grouped} onClick={() => onIndent(selectedUids, 1)} title={grouped ? 'No disponible con agrupación' : 'Aumentar sangría: mete la tarea dentro de la anterior, que pasa a ser una fase (resumen) (Tab).'} aria-label="Aumentar sangría"><Icon name="indent" /></button>
          <button className="btn icon" disabled={!moveTarget(-1)} onClick={() => moveBy(-1)} title="Subir (Alt+Mayús+↑). También puedes arrastrar el número de fila." aria-label="Subir tarea"><Icon name="arrowUp" /></button>
          <button className="btn icon" disabled={!moveTarget(1)} onClick={() => moveBy(1)} title="Bajar (Alt+Mayús+↓)" aria-label="Bajar tarea"><Icon name="arrowDown" /></button>
          <button className="btn" disabled={!selectedTask || selectedTask.summary} onClick={() => selectedTask && setAssignUid(selectedTask.uid)} title="Elige quién hace la tarea seleccionada y con qué dedicación. También puedes crear un recurso nuevo desde aquí."><Icon name="users" /> Recursos…</button>
          <button className="btn" disabled={!selectedUids.length} onClick={() => onDelete(selectedUids)} title="Elimina las tareas seleccionadas (Supr). Se puede deshacer con Ctrl+Z."><Icon name="trash" /> Eliminar</button>
          {selectedUids.length > 1 && <span className="muted" role="status">{selectedUids.length} seleccionadas</span>}
        </div>
        <div className="toolbar-group">
          <span className="muted" title="Escala de tiempo del Gantt: de días a trimestres.">Escala</span>
          <button className="btn icon" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Alejar" title="Alejar el Gantt: ver más tiempo con menos detalle."><Icon name="minus" /></button>
          <button className="btn icon" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Acercar" title="Acercar el Gantt: ver menos tiempo con más detalle."><Icon name="plus" /></button>
          <button
            className="btn"
            title="Desplaza el Gantt hasta la fecha de hoy."
            onClick={() => ganttRef.current && (ganttRef.current.scrollLeft = Math.max(0, scale.x(Date.now()) - ganttRef.current.clientWidth / 2))}
          >
            Hoy
          </button>
        </div>
      </div>

      {chip === 'leveling' && (
        <div className="toolbar leveling-bar" role="region" aria-label="Redistribución">
          <span className={overalloc?.resources.length ? 'overload-note' : 'muted'}>
            {!!overalloc?.resources.length && <Icon name="alert" />}
            {overalloc == null
              ? 'Revisando sobreasignaciones…'
              : overalloc.resources.length === 0
                ? 'Ningún recurso sobreasignado.'
                : `${overalloc.resources.length} recurso${overalloc.resources.length > 1 ? 's' : ''} sobreasignado${overalloc.resources.length > 1 ? 's' : ''} en ${overalloc.taskUids.length} tarea${overalloc.taskUids.length > 1 ? 's' : ''}: ${overalloc.resources.map((r) => r.name).join(', ')}.`}
          </span>
          <button className="btn" onClick={() => setFilterId(OVERALLOCATED)} disabled={!overalloc?.taskUids.length} title="Filtra la tabla para ver solo las tareas con algún recurso sobreasignado.">Ver tareas afectadas</button>
          <span className="toolbar-group">
            <select value={levelRes} onChange={(e) => setLevelRes(e.target.value)} aria-label="Recursos a redistribuir" title="Redistribuir todos los recursos o solo uno.">
              <option value="">Todos los recursos</option>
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
              title="Retrasa las tareas de menor prioridad hasta que ningún recurso esté sobreasignado. Se deshace con Ctrl+Z."
            >
              Redistribuir ahora
            </button>
          </span>
          <button className="btn" onClick={onClearLeveling} disabled={!snapshot.tasks.some((t) => t.levelingDelay)} title="Pone a cero todos los retrasos de redistribución: las tareas vuelven a sus fechas sin redistribuir.">Quitar redistribución</button>
          <span className="muted hint">
            Recalcula todos los retrasos: las tareas empezadas y las de mayor prioridad conservan su sitio. También puedes escribir un retraso a mano («3ed» = 3 días transcurridos).
          </span>
        </div>
      )}

      <div className="toolbar filter-bar" role="search" aria-label="Filtrar y agrupar tareas">
        <label className="inline-field" title="Muestra solo algunas tareas (críticas, hitos, en curso…). Las fases que las contienen se ven atenuadas para no perder el contexto.">
          <span>Filtro</span>
          <select value={filterId} onChange={(e) => setFilterId(e.target.value)}>
            <option value="">Todas las tareas</option>
            <option value={OVERALLOCATED}>Con recursos sobreasignados</option>
            <option value={MINE} disabled={!meHere}>{meHere ? `Mis tareas (${me})` : 'Mis tareas (elige quién eres en Mi trabajo)'}</option>
            <option value={RANGE}>Activas entre dos fechas…</option>
            {options?.filters.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
        {filterId === RANGE && (
          <span className="toolbar-group" role="group" aria-label="Rango de fechas" title="Tareas que están en marcha en algún día de este rango (ambos días incluidos).">
            <input type="date" aria-label="Desde" value={toInputDate(range.from)} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: Date.parse(e.target.value) }))} />
            <span className="muted small">a</span>
            <input type="date" aria-label="Hasta" value={toInputDate(range.to)} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: Date.parse(e.target.value) }))} />
          </span>
        )}
        <label className="inline-field" title="Ordena las tareas en grupos (por recurso, por duración, críticas…) en lugar de por su estructura (EDT).">
          <span>Agrupar</span>
          <select value={grouperId} onChange={(e) => (setGrouperId(e.target.value), setCollapsedGroups(new Set()))}>
            <option value="">Sin agrupar (EDT)</option>
            {options?.groupers.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </label>
        <label className="inline-field" title="Muestra solo las tareas asignadas a un recurso.">
          <span>Recurso</span>
          <select value={resourceUid ?? ''} onChange={(e) => setResourceUid(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Todos</option>
            {snapshot.resources.map((r) => (
              <option key={r.uid} value={r.uid}>{r.name}</option>
            ))}
          </select>
        </label>
        <input
          type="search"
          className="search"
          placeholder="Buscar tarea o nº…"
          title="Busca por nombre o número de tarea. No distingue mayúsculas ni tildes."
          aria-label="Buscar tarea"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {filtering && (
          <span className="toolbar-group">
            <span className="muted" role="status">
              {shownTasks} de {snapshot.tasks.length} tareas
            </span>
            <button className="btn" onClick={clearView}>Quitar filtros</button>
          </span>
        )}
        {isScenario && (
          <span className="legend" title="Comparación con el plan base">
            <i className="lg ghost" /> posición en el plan base <i className="lg added" /> tarea nueva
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
          <button className="btn icon" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-label="Mostrar u ocultar panel de recursos">
            <Icon name={panelOpen ? 'chevronDown' : 'chevronRight'} />
          </button>
          <h2>Recursos</h2>
          {panelOpen && (
            <span className="legend"><i className="lg load" /> asignado <i className="lg overload" /> sobreasignado <i className="lg capacity" /> capacidad</span>
          )}
        </header>
        {panelOpen && (
          <div className="panel-body">
            <ul className="res-list scroll" aria-label="Recursos del proyecto">
              {snapshot.resources.length === 0 && <li className="muted">Sin recursos</li>}
              {snapshot.resources.map((r) => (
                <li key={r.uid}>
                  <button className={`res-item${r.uid === panelResource ? ' active' : ''}`} onClick={() => setPanelResource(r.uid)}>
                    <span className="avatar" aria-hidden>{(r.initials || r.name).slice(0, 2).toUpperCase()}</span>
                    <span className="ellipsis" title={r.name}>{r.name}</span>
                    {overloadedResources.has(r.uid) && <span className="overload-dot" title="Sobreasignado" aria-label="Sobreasignado" />}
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
