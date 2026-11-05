import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot, Task, TaskChanges } from '../api';
import { CHIPS, COLUMNS, type ViewChip } from '../columns';
import { visibleRows } from '../rows';
import { makeScale, ZOOMS } from '../scale';
import { DAY } from '../time';
import { Gantt, type DragKind } from './Gantt';
import { Histogram } from './Histogram';
import { WbsTable } from './WbsTable';

interface Props {
  snapshot: Snapshot;
  version: number;
  onEdit: (uid: number, changes: TaskChanges) => Promise<boolean>;
  onAdd: (afterUid: number | null) => void;
  onDelete: (uid: number) => void;
  onIndent: (uid: number, delta: 1 | -1) => void;
}

export function ProjectView({ snapshot, version, onEdit, onAdd, onDelete, onIndent }: Props) {
  const [chip, setChip] = useState<ViewChip>('entry');
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [zoom, setZoom] = useState(3);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelResource, setPanelResource] = useState<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const ganttRef = useRef<HTMLDivElement>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => visibleRows(snapshot, collapsed, chip === 'usage'), [snapshot, collapsed, chip]);
  const scale = useMemo(
    () => makeScale(snapshot.project.start, snapshot.project.finish, ZOOMS[zoom]),
    [snapshot.project.start, snapshot.project.finish, zoom],
  );
  const columns = COLUMNS[chip];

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

  const selectedTask = snapshot.tasks.find((t) => t.uid === selected) ?? null;

  const onKey = (e: React.KeyboardEvent) => {
    const idx = rows.findIndex((r) => r.kind === 'task' && r.task.uid === selected);
    const move = (d: number) => {
      for (let i = idx + d; i >= 0 && i < rows.length; i += d) {
        const r = rows[i];
        if (r.kind === 'task') {
          setSelected(r.task.uid);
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
    else if (e.key === 'Delete' && selected != null) onDelete(selected);
    else if (e.key === 'Tab' && selected != null) onIndent(selected, e.shiftKey ? -1 : 1);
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
            <button key={c.id} role="tab" aria-selected={chip === c.id} className={`chip${chip === c.id ? ' active' : ''}`} onClick={() => setChip(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="toolbar-group">
          <button className="btn" onClick={() => onAdd(selected)} title="Insertar tarea (Insert)">+ Tarea</button>
          <button className="btn icon" disabled={!selectedTask} onClick={() => selected != null && onIndent(selected, -1)} title="Reducir sangría (Mayús+Tab)" aria-label="Reducir sangría">⇤</button>
          <button className="btn icon" disabled={!selectedTask} onClick={() => selected != null && onIndent(selected, 1)} title="Aumentar sangría (Tab)" aria-label="Aumentar sangría">⇥</button>
          <button className="btn" disabled={!selectedTask} onClick={() => selected != null && onDelete(selected)} title="Eliminar (Supr)">Eliminar</button>
        </div>
        <div className="toolbar-group">
          <span className="muted">Escala</span>
          <button className="btn icon" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Alejar">−</button>
          <button className="btn icon" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Acercar">+</button>
          <button
            className="btn"
            onClick={() => ganttRef.current && (ganttRef.current.scrollLeft = Math.max(0, scale.x(Date.now()) - ganttRef.current.clientWidth / 2))}
          >
            Hoy
          </button>
        </div>
      </div>

      <div className="split" ref={bodyRef}>
        <WbsTable
          ref={tableRef}
          rows={rows}
          columns={columns}
          selectedUid={selected}
          collapsed={collapsed}
          scrollTop={scrollTop}
          viewportHeight={viewport}
          onScroll={(top) => syncTop(top, 'table')}
          onSelect={setSelected}
          onToggle={toggle}
          onEdit={onEdit}
          onKey={onKey}
        />
        <Gantt
          ref={ganttRef}
          rows={rows}
          scale={scale}
          scrollTop={scrollTop}
          viewportHeight={viewport}
          selectedUid={selected}
          showBaseline={chip === 'baseline'}
          onScroll={(top, left) => {
            syncTop(top, 'gantt');
            if (histRef.current) histRef.current.scrollLeft = left;
          }}
          onSelect={setSelected}
          onDrag={onDrag}
        />
      </div>

      <section className={`panel resource-panel${panelOpen ? '' : ' closed'}`}>
        <header className="panel-head">
          <button className="btn icon" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-label="Mostrar u ocultar panel de recursos">
            {panelOpen ? '▾' : '▸'}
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
    </div>
  );
}
