import { useEffect, useMemo, useState } from 'react';
import type { Link, ProjectChanges, ProjectInfo, Resource, ResourceChange, Snapshot, Task } from '../api';
import { percent, toInputDate, withDay } from '../time';

/** Shared modal frame: Escape and clicking outside cancel. */
export function Modal(props: { title: string; onCancel: () => void; children: React.ReactNode; wide?: boolean; onSubmit: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={props.title} onMouseDown={props.onCancel}>
      <form
        className={`dialog${props.wide ? ' wide' : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit();
        }}
      >
        <h2>{props.title}</h2>
        {props.children}
      </form>
    </div>
  );
}

export function Actions(props: { onCancel: () => void; submit: string; disabled?: boolean; danger?: boolean; extra?: React.ReactNode }) {
  return (
    <div className="dialog-actions">
      {props.extra}
      <span className="spacer" />
      <button type="button" className="btn" onClick={props.onCancel}>Cancelar</button>
      <button type="submit" className={`btn ${props.danger ? 'danger' : 'primary'}`} disabled={props.disabled}>{props.submit}</button>
    </div>
  );
}

/** Project information: the fields of the desktop "Project Information" dialog the web supports. */
export function ProjectInfoDialog(props: { project: ProjectInfo; onSave: (changes: ProjectChanges) => void; onCancel: () => void }) {
  const p = props.project;
  const [name, setName] = useState(p.name);
  const [start, setStart] = useState(toInputDate(p.start));
  const [manager, setManager] = useState(p.manager?.trim() ?? '');
  const [statusDate, setStatusDate] = useState(toInputDate(p.statusDate));
  const [notes, setNotes] = useState(p.notes ?? '');
  const submit = () => {
    const changes: ProjectChanges = {};
    if (name.trim() && name.trim() !== p.name) changes.name = name.trim();
    if (start && start !== toInputDate(p.start)) changes.start = withDay(p.start, start); // keeps the working start hour
    if (manager !== (p.manager?.trim() ?? '')) changes.manager = manager;
    if (statusDate && statusDate !== toInputDate(p.statusDate)) changes.statusDate = withDay(p.statusDate ?? p.start, statusDate);
    if (notes !== (p.notes ?? '')) changes.notes = notes;
    props.onSave(changes);
  };
  return (
    <Modal title="Información del proyecto" onCancel={props.onCancel} onSubmit={submit}>
      <label>
        Nombre
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <div className="field-row">
        <label>
          Inicio
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label title="El día al que se refiere el seguimiento: el avance esperado y las tareas vencidas se miden hasta esta fecha. Vacío = hoy.">
          <span className="help-label">Fecha de estado</span>
          <input type="date" value={statusDate} onChange={(e) => setStatusDate(e.target.value)} />
        </label>
      </div>
      <p className="muted small">Al cambiar el inicio, el motor reprograma todas las tareas que no tienen restricciones propias.</p>
      <label>
        Responsable
        <input value={manager} onChange={(e) => setManager(e.target.value)} />
      </label>
      <label>
        Notas
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <Actions onCancel={props.onCancel} submit="Aplicar" />
    </Modal>
  );
}

interface Pick {
  checked: boolean;
  units: string; // percent for work resources
}

/** Resource picker: builds the engine's resource text ("Ana[50%];Luis") from checkboxes and units. */
export function AssignDialog(props: {
  task: Task;
  snapshot: Snapshot;
  onSave: (resourceNames: string) => void;
  onAddResource: (name: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { task, snapshot } = props;
  const current = useMemo(() => {
    const m = new Map<number, number>();
    for (const a of snapshot.assignments) if (a.taskUid === task.uid) m.set(a.resourceUid, a.units);
    return m;
  }, [snapshot.assignments, task.uid]);
  const [picks, setPicks] = useState<Record<number, Pick>>(() => {
    const o: Record<number, Pick> = {};
    for (const r of snapshot.resources)
      o[r.uid] = { checked: current.has(r.uid), units: String(Math.round((current.get(r.uid) ?? Math.min(1, r.maxUnits || 1)) * 100)) };
    return o;
  });
  // resources added from the dialog show up with the next snapshot
  useEffect(() => {
    setPicks((p) => {
      const o = { ...p };
      for (const r of snapshot.resources) if (!o[r.uid]) o[r.uid] = { checked: true, units: '100' };
      return o;
    });
  }, [snapshot.resources]);
  const [filter, setFilter] = useState('');
  const [newName, setNewName] = useState('');

  const text = snapshot.resources
    .filter((r) => picks[r.uid]?.checked)
    .map((r) => {
      const u = Number(picks[r.uid].units);
      return r.type === 'material' || !Number.isFinite(u) || u === 100 ? r.name : `${r.name}[${u}%]`;
    })
    .join(';');
  const risky = snapshot.resources.filter((r) => picks[r.uid]?.checked && /[;[\]]/.test(r.name));
  const shown = snapshot.resources.filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const set = (r: Resource, change: Partial<Pick>) => setPicks({ ...picks, [r.uid]: { ...picks[r.uid], ...change } });

  return (
    <Modal title={`Recursos de «${task.name}»`} onCancel={props.onCancel} onSubmit={() => props.onSave(text)} wide>
      {snapshot.resources.length > 6 && (
        <input type="search" className="search" placeholder="Filtrar recursos…" aria-label="Filtrar recursos" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      <div className="assign-list" role="group" aria-label="Recursos">
        {snapshot.resources.length === 0 && <p className="muted">El proyecto no tiene recursos todavía. Añade uno abajo.</p>}
        {shown.map((r) => (
          <div key={r.uid} className={`assign-row${picks[r.uid]?.checked ? ' on' : ''}`}>
            <label className="assign-name">
              <input type="checkbox" checked={!!picks[r.uid]?.checked} onChange={(e) => set(r, { checked: e.target.checked })} />
              <span className="ellipsis" title={r.name}>{r.name}</span>
              <span className="muted small">{r.type === 'material' ? 'material' : `máx. ${percent(r.maxUnits)}`}</span>
            </label>
            {r.type === 'work' && (
              <label className="assign-units">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={picks[r.uid]?.units ?? '100'}
                  disabled={!picks[r.uid]?.checked}
                  aria-label={`Unidades de ${r.name} (%)`}
                  title="Dedicación a esta tarea: 100 % = jornada completa, 50 % = media jornada."

                  onChange={(e) => set(r, { units: e.target.value })}
                />
                %
              </label>
            )}
          </div>
        ))}
      </div>
      <div className="field-row">
        <input placeholder="Nuevo recurso…" aria-label="Nombre del nuevo recurso" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button
          type="button"
          className="btn"
          disabled={!newName.trim()}
          onClick={async () => {
            await props.onAddResource(newName.trim());
            setNewName('');
          }}
        >
          + Añadir al proyecto
        </button>
      </div>
      <p className="muted small">
        El motor recibe: <code>{text || '(sin recursos)'}</code>. En tareas con esfuerzo fijo el trabajo total se mantiene: añadir recursos acorta la duración y quitarlos la vuelve a alargar.
      </p>
      {risky.length > 0 && <p className="warn-text">Los nombres con «;» o corchetes ({risky.map((r) => r.name).join(', ')}) pueden confundir al motor.</p>}
      <Actions onCancel={props.onCancel} submit="Asignar" />
    </Modal>
  );
}

/** Edits or removes one dependency; saving rewrites the successor's predecessors in the engine's syntax. */
export function LinkDialog(props: {
  predecessor: Task;
  successor: Task;
  link: Link;
  onSave: (type: Link['type'], lag: string) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<Link['type']>(props.link.type);
  const [lag, setLag] = useState(props.link.lagText ?? '');
  return (
    <Modal title="Vínculo" onCancel={props.onCancel} onSubmit={() => props.onSave(type, lag.trim())}>
      <p>
        <strong>{props.predecessor.id}. {props.predecessor.name}</strong> → <strong>{props.successor.id}. {props.successor.name}</strong>
      </p>
      <div className="field-row">
        <label>
          Tipo
          <select value={type} onChange={(e) => setType(e.target.value as Link['type'])}>
            <option value="FS">Fin → Comienzo (FC)</option>
            <option value="SS">Comienzo → Comienzo (CC)</option>
            <option value="FF">Fin → Fin (FF)</option>
            <option value="SF">Comienzo → Fin (CF)</option>
          </select>
        </label>
        <label>
          Demora
          <input value={lag} placeholder="0" onChange={(e) => setLag(e.target.value)} aria-describedby="lag-help" />
        </label>
      </div>
      <p id="lag-help" className="muted small">Formato del motor: «2d», «-1d» (adelanto), «4h», «3ed» (días transcurridos).</p>
      <Actions
        onCancel={props.onCancel}
        submit="Guardar"
        extra={
          <button type="button" className="btn danger" onClick={props.onDelete}>Eliminar vínculo</button>
        }
      />
    </Modal>
  );
}

/** "Save changes?" before closing a project with unsaved work. */
export function ConfirmCloseDialog(props: { name: string; onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  return (
    <Modal title="Cambios sin guardar" onCancel={props.onCancel} onSubmit={props.onSave}>
      <p>¿Guardar los cambios de «{props.name}» antes de cerrarlo?</p>
      <Actions
        onCancel={props.onCancel}
        submit="Guardar y cerrar"
        extra={
          <button type="button" className="btn danger" onClick={props.onDiscard}>Cerrar sin guardar</button>
        }
      />
    </Modal>
  );
}

type ResAction = 'keep' | 'remove' | `to:${number}`;

/**
 * "What if": copies the plan with resource changes (capacity, or a resource leaving and its
 * tasks going to someone else) and, by default, levels the copy so nobody is overallocated.
 */
export function ScenarioDialog(props: {
  snapshot: Snapshot;
  onCreate: (body: { name: string; changes: ResourceChange[]; level: boolean }) => void;
  onCancel: () => void;
}) {
  const work = props.snapshot.resources.filter((r) => r.type === 'work');
  const [name, setName] = useState(`${props.snapshot.project.name} · escenario`);
  const [level, setLevel] = useState(true);
  const [rows, setRows] = useState<Record<number, { units: string; action: ResAction }>>(() =>
    Object.fromEntries(work.map((r) => [r.uid, { units: String(Math.round(r.maxUnits * 100)), action: 'keep' as ResAction }])),
  );
  const set = (uid: number, change: Partial<{ units: string; action: ResAction }>) => setRows({ ...rows, [uid]: { ...rows[uid], ...change } });
  const changes: ResourceChange[] = work.flatMap((r) => {
    const row = rows[r.uid];
    const units = Number(row.units);
    const capChanged = Number.isFinite(units) && units !== Math.round(r.maxUnits * 100);
    const removed = row.action !== 'keep';
    if (!capChanged && !removed) return [];
    return [{
      resourceUid: r.uid,
      maxUnits: capChanged && !removed ? `${units}%` : null,
      reassignTo: row.action.startsWith('to:') ? Number(row.action.slice(3)) : null,
      remove: removed,
    }];
  });
  return (
    <Modal title="Nuevo escenario" wide onCancel={props.onCancel} onSubmit={() => props.onCreate({ name: name.trim(), changes, level })}>
      <p className="muted small">
        Se crea una copia del plan; el plan original no cambia. Después puedes compararlos y, si te sirve, adoptar el escenario como plan.
      </p>
      <label>
        Nombre del escenario
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      {work.length > 0 ? (
        <div className="assign-list" role="group" aria-label="Recursos en el escenario">
          {work.map((r) => (
            <div key={r.uid} className={`assign-row${rows[r.uid].action !== 'keep' ? ' removed' : ''}`}>
              <span className="assign-name">
                <span className="ellipsis" title={r.name}>{r.name}</span>
              </span>
              <label className="assign-units">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={rows[r.uid].units}
                  disabled={rows[r.uid].action !== 'keep'}
                  aria-label={`Capacidad de ${r.name} (%)`}
                  title="Capacidad del recurso en el escenario: 100 % = una persona a jornada completa, 200 % = dos personas."

                  onChange={(e) => set(r.uid, { units: e.target.value })}
                />
                %
              </label>
              <select value={rows[r.uid].action} onChange={(e) => set(r.uid, { action: e.target.value as ResAction })} aria-label={`Qué pasa con ${r.name}`}>
                <option value="keep">Se queda</option>
                {work.filter((o) => o.uid !== r.uid && rows[o.uid].action === 'keep').map((o) => (
                  <option key={o.uid} value={`to:${o.uid}`}>Sale: sus tareas pasan a {o.name}</option>
                ))}
                <option value="remove">Sale: sus tareas quedan sin recurso</option>
              </select>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">El plan no tiene recursos de trabajo; el escenario será una copia exacta.</p>
      )}
      <label className="check-row" title="Retrasa las tareas que hagan falta para que ningún recurso tenga más trabajo que horas disponibles. Así ves el fin realista del escenario.">
        <input type="checkbox" checked={level} onChange={(e) => setLevel(e.target.checked)} />
        Redistribuir automáticamente para que nadie quede sobreasignado
      </label>
      <p className="muted small">
        {changes.length === 0 ? 'Sin cambios de recursos: una copia para probar cambios a mano.' : `${changes.length} cambio${changes.length > 1 ? 's' : ''} de recursos.`}
      </p>
      <Actions onCancel={props.onCancel} submit="Crear escenario" disabled={!name.trim()} />
    </Modal>
  );
}

/** Adopting a scenario replaces the plan it was copied from. */
export function DiscardScenarioDialog(props: { scenario: string; base: string; onDiscard: () => void; onCancel: () => void }) {
  return (
    <Modal title="Descartar escenario" onCancel={props.onCancel} onSubmit={props.onDiscard}>
      <p>Se cierra «{props.scenario}» sin guardar y vuelves a «{props.base}», que no cambió.</p>
      <p className="muted small">Los cambios hechos en el escenario se pierden.</p>
      <Actions onCancel={props.onCancel} submit="Descartar" danger />
    </Modal>
  );
}

export function AdoptDialog(props: { scenario: string; base: string; onAdopt: () => void; onCancel: () => void }) {
  return (
    <Modal title="Adoptar escenario" onCancel={props.onCancel} onSubmit={props.onAdopt}>
      <p>
        «{props.scenario}» pasa a ser el plan «{props.base}»: toma su nombre y su archivo, y el plan anterior se cierra sin guardar sus cambios.
      </p>
      <p className="muted small">El archivo no se escribe hasta que guardes. Si te arrepientes, cierra sin guardar y vuelve a abrir el archivo.</p>
      <Actions onCancel={props.onCancel} submit="Adoptar como plan" />
    </Modal>
  );
}
