import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import type { Resource, ResourceChanges, Snapshot } from '../api';
import { makeScale } from '../scale';
import { hours, money, percent } from '../time';
import { Histogram } from './Histogram';

interface Props {
  snapshot: Snapshot;
  version: number;
  onAdd: () => void;
  onDelete: (uid: number) => void;
  onEdit: (uid: number, changes: ResourceChanges) => Promise<boolean>;
}

interface Col {
  id: keyof ResourceChanges | 'work' | 'cost' | 'type';
  label: string;
  width: number;
  get: (r: Resource) => string;
  editable?: boolean;
  align?: 'right';
  help?: string;
}

const COLS: Col[] = [
  { id: 'name', label: 'Nombre', width: 12, get: (r) => r.name, editable: true, help: 'Nombre de la persona, equipo o material. Es el que se usa en la columna Recursos de las tareas.' },
  { id: 'initials', label: 'Iniciales', width: 5, get: (r) => r.initials ?? '', editable: true, help: 'Abreviatura opcional del nombre.' },
  { id: 'type', label: 'Tipo', width: 6, get: (r) => (r.type === 'material' ? 'Material' : 'Trabajo'), help: 'Trabajo: personas o equipos que aportan horas y tienen calendario. Material: consumibles que se cuentan por cantidad (no se sobreasignan).' },
  { id: 'group', label: 'Grupo', width: 8, get: (r) => r.group ?? '', editable: true, help: 'Equipo o departamento, libre. Sirve para agrupar y filtrar.' },
  { id: 'maxUnits', label: 'Capacidad máx.', width: 7, get: (r) => percent(r.maxUnits), editable: true, align: 'right', help: 'Cuánto puede trabajar a la vez: 100 % = una persona a jornada completa, 50 % = media jornada, 300 % = un equipo de tres. Por encima de esto el recurso queda sobreasignado.' },
  { id: 'standardRate', label: 'Tasa estándar', width: 8, get: (r) => r.standardRateText ?? '', editable: true, align: 'right', help: 'Precio por hora de trabajo, p. ej. «$25/hora». Con él se calcula el costo de las tareas.' },
  { id: 'costPerUse', label: 'Costo/uso', width: 7, get: (r) => r.costPerUseText ?? '', editable: true, align: 'right', help: 'Costo fijo que se suma cada vez que el recurso se asigna a una tarea, además de las horas (p. ej. un traslado).' },
  { id: 'work', label: 'Trabajo', width: 6.5, get: (r) => hours(r.workHours), align: 'right', help: 'Horas asignadas en total, sumando todas sus tareas.' },
  { id: 'cost', label: 'Costo', width: 7.5, get: (r) => money(r.cost), align: 'right', help: 'Costo total del recurso en el proyecto: horas por tasa, más los costos por uso.' },
];

export function ResourcesView({ snapshot, version, onAdd, onDelete, onEdit }: Props) {
  const [selected, setSelected] = useState<number | null>(snapshot.resources[0]?.uid ?? null);
  const [editing, setEditing] = useState<{ uid: number; col: string; value: string } | null>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const span = snapshot.project.finish - snapshot.project.start;
  const scale = useMemo(
    () => makeScale(snapshot.project.start, snapshot.project.finish, span > 400 * 86_400_000 ? 2 : span > 120 * 86_400_000 ? 4 : 8),
    [snapshot.project.start, snapshot.project.finish, span],
  );
  useEffect(() => {
    if (selected != null && !snapshot.resources.some((r) => r.uid === selected)) setSelected(snapshot.resources[0]?.uid ?? null);
  }, [snapshot.resources, selected]);

  const commit = async (r: Resource, c: Col, value: string) => {
    setEditing(null);
    if (value !== c.get(r)) await onEdit(r.uid, { [c.id]: value } as ResourceChanges);
  };
  const width = `${COLS.reduce((s, c) => s + c.width, 0) + 3}rem`;

  return (
    <div className="resources-view">
      <div className="toolbar">
        <button className="btn" onClick={onAdd} title="Añade un recurso nuevo (persona, equipo o material) al proyecto."><Icon name="plus" /> Recurso</button>
        <button className="btn" disabled={selected == null} onClick={() => selected != null && onDelete(selected)} title="Elimina el recurso seleccionado y lo quita de sus tareas. Se puede deshacer con Ctrl+Z.">
          <Icon name="trash" /> Eliminar
        </button>
        <span className="muted hint">Doble clic para editar. Las tasas y capacidades usan el formato del motor (p. ej. «50 %», «$25/hora»).</span>
      </div>
      <div className="res-table scroll" role="grid" aria-label="Recursos">
        <div className="wbs-head static" style={{ width }} role="row">
          <div className="cell num">#</div>
          {COLS.map((c) => (
            <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${c.width}rem` }} role="columnheader" title={c.help ? `${c.label}: ${c.help}` : undefined}>
              <span className={c.help ? 'help-label' : undefined}>{c.label}</span>
            </div>
          ))}
        </div>
        {snapshot.resources.length === 0 && <div className="empty">Sin recursos. Usa «Recurso» para crear uno.</div>}
        {snapshot.resources.map((r) => (
          <div key={r.uid} className={`wbs-row static${r.uid === selected ? ' selected' : ''}`} style={{ width }} role="row" onMouseDown={() => setSelected(r.uid)}>
            <div className="cell num">{r.id}</div>
            {COLS.map((c) => (
              <div
                key={c.id}
                className={`cell ${c.align ?? ''}${c.editable ? ' editable' : ''}`}
                style={{ width: `${c.width}rem` }}
                onDoubleClick={() => c.editable && setEditing({ uid: r.uid, col: c.id, value: c.get(r) })}
              >
                {editing?.uid === r.uid && editing.col === c.id ? (
                  <input
                    autoFocus
                    className="cell-input"
                    value={editing.value}
                    onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commit(r, c, editing.value);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    onBlur={() => commit(r, c, editing.value)}
                  />
                ) : (
                  <span className="ellipsis" title={c.get(r)}>{c.get(r)}</span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      <section className="panel">
        <header className="panel-head">
          <h2>Carga de trabajo</h2>
          <span className="muted">{snapshot.resources.find((r) => r.uid === selected)?.name ?? 'Selecciona un recurso'}</span>
          <span className="legend"><i className="lg load" /> asignado <i className="lg overload" /> sobreasignado <i className="lg capacity" /> capacidad</span>
        </header>
        <div className="hist-scroll scroll" ref={histRef}>
          {selected != null && <Histogram projectId={snapshot.project.id} resourceUid={selected} scale={scale} version={version} height={170} axis />}
        </div>
      </section>
    </div>
  );
}
