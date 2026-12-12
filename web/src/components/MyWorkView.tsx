import { useEffect, useMemo, useState } from 'react';
import { api, type Assignment, type ProjectInfo, type Snapshot, type Task } from '../api';
import { sameName, useMe } from '../me';
import { DAY, formatDate, hours, percent } from '../time';
import { Tile } from './TrackingView';

/**
 * Mi trabajo (D-36): the tasks of one person across the open plans, by urgency, with their
 * progress editable in place. The app has no accounts: the user picks their resource name once
 * and the browser remembers it (me.ts). Scenarios are copies and are left out.
 */

interface Props {
  open: ProjectInfo[];
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  /** a plan changed here (its new snapshot) */
  onChanged: (s: Snapshot) => void;
  onOpenTask: (projectId: string, uid: number) => void;
  onPortfolio: () => void;
}

interface Item {
  project: ProjectInfo;
  task: Task;
  assignment: Assignment;
}

const SOON = 14 * DAY;

export function MyWorkView({ open, version, run, onChanged, onOpenTask, onPortfolio }: Props) {
  const ids = open.filter((p) => !p.scenarioOf).map((p) => p.id).join(',');
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null);
  const [me, setMe] = useMe();

  useEffect(() => {
    let live = true;
    run(async () => {
      const list = await Promise.all(ids.split(',').filter(Boolean).map((id) => api.snapshot(id)));
      if (live) setSnaps(list);
    });
    return () => {
      live = false;
    };
  }, [ids, version, run]);

  const people = useMemo(() => {
    const names = new Map<string, string>();
    for (const s of snaps ?? []) for (const r of s.resources) if (r.type === 'work' && r.name.trim()) names.set(r.name.trim().toLocaleLowerCase(), r.name.trim());
    return [...names.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }, [snaps]);
  const who = people.find((n) => sameName(n, me)) ?? '';

  const items = useMemo(() => {
    const out: Item[] = [];
    if (!who) return out;
    for (const s of snaps ?? []) {
      const mine = new Set(s.resources.filter((r) => r.type === 'work' && sameName(r.name, who)).map((r) => r.uid));
      const byUid = new Map(s.tasks.map((t) => [t.uid, t]));
      for (const a of s.assignments) {
        const t = mine.has(a.resourceUid) ? byUid.get(a.taskUid) : undefined;
        if (t && !t.summary) out.push({ project: s.project, task: t, assignment: a });
      }
    }
    return out;
  }, [snaps, who]);

  const today = Date.now();
  const pending = items.filter((i) => i.task.percentComplete < 1);
  const byStart = (a: Item, b: Item) => a.task.start - b.task.start;
  const overdue = pending.filter((i) => i.task.finish < today).sort((a, b) => a.task.finish - b.task.finish);
  const doing = pending.filter((i) => i.task.start <= today && i.task.finish >= today).sort((a, b) => a.task.finish - b.task.finish);
  const soon = pending.filter((i) => i.task.start > today && i.task.start <= today + SOON).sort(byStart);
  const later = pending.filter((i) => i.task.start > today + SOON).sort(byStart);
  const done = items.filter((i) => i.task.percentComplete >= 1).sort((a, b) => b.task.finish - a.task.finish);
  const left = pending.reduce((s, i) => s + i.assignment.workHours * (1 - i.task.percentComplete), 0);
  const multi = new Set(items.map((i) => i.project.id)).size > 1;

  const save = (projectId: string, uid: number, value: number) =>
    run(async () => {
      const s = await api.updateTask(projectId, uid, { percentComplete: value });
      setSnaps((list) => list?.map((x) => (x.project.id === projectId ? s : x)) ?? null);
      onChanged(s);
    });

  if (snaps && snaps.length === 0)
    return (
      <div className="not-available">
        <h2>Mi trabajo</h2>
        <p className="muted">No hay proyectos abiertos. Abre los proyectos en los que trabajas para ver aquí tus tareas.</p>
        <button className="btn primary" onClick={onPortfolio}>Ir a Cartera</button>
      </div>
    );

  return (
    <div className="tracking mywork scroll">
      <div className="toolbar tracking-bar">
        <label className="inline-field" title="Tu nombre tal como aparece en los recursos de los planes. Se recuerda en este navegador y también lo usa el filtro «Mis tareas» de la vista Proyecto.">
          <span>Soy</span>
          <select value={who} onChange={(e) => setMe(e.target.value)}>
            <option value="">Elige tu nombre…</option>
            {people.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <span className="muted small">
          {who ? `Tareas de ${who} en ${ids.split(',').filter(Boolean).length === 1 ? 'el proyecto abierto' : 'los proyectos abiertos'}, a hoy (${new Date(today).toLocaleDateString('es', { day: '2-digit', month: '2-digit', year: '2-digit' })}).` : 'Elige quién eres para ver tus tareas.'}
        </span>
      </div>

      {snaps && !who && (
        <div className="not-available">
          <h2>¿Quién eres?</h2>
          <p className="muted">
            {people.length
              ? 'Elige tu nombre en la lista de arriba: son las personas asignadas en los proyectos abiertos.'
              : 'Los proyectos abiertos no tienen personas asignadas. Añade recursos en la sección Recursos.'}
            {me && people.length ? ` («${me}» no aparece en los proyectos abiertos.)` : ''}
          </p>
        </div>
      )}

      {who && (
        <>
          <section className="tiles" aria-label="Resumen">
            <Tile label="Vencidas" help="Tareas tuyas cuyo fin ya pasó y que no están al 100 %." value={String(overdue.length)} status={overdue.length ? 'critical' : 'good'} statusText={overdue.length ? 'Revisar' : 'Ninguna'} />
            <Tile label="En curso" help="Tareas tuyas que deberían estar en marcha hoy." value={String(doing.length)} />
            <Tile label="Próximas 2 semanas" help="Tareas tuyas que empiezan en los próximos 14 días." value={String(soon.length)} />
            <Tile label="Trabajo pendiente" help="Tus horas asignadas en tareas sin terminar, descontando el avance registrado." value={hours(left)} sub={`${pending.length} tareas sin terminar`} />
          </section>

          <div className="tracking-lists">
            <MyList title="Vencidas" empty="Nada vencido." items={overdue} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
            <MyList title="En curso" empty="Nada en curso hoy." items={doing} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
            <MyList title="Próximas 2 semanas" empty="Nada empieza en las próximas 2 semanas." items={soon} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
          </div>
          {later.length > 0 && <MyList title="Más adelante" items={later} today={today} multi={multi} onSave={save} onOpen={onOpenTask} collapsed />}
          {done.length > 0 && <MyList title="Terminadas" items={done} today={today} multi={multi} onSave={save} onOpen={onOpenTask} collapsed />}
        </>
      )}
    </div>
  );
}

function MyList(props: {
  title: string;
  empty?: string;
  items: Item[];
  today: number;
  multi: boolean;
  collapsed?: boolean;
  onSave: (projectId: string, uid: number, value: number) => void;
  onOpen: (projectId: string, uid: number) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all || props.collapsed ? props.items : props.items.slice(0, 8);
  const list =
    props.items.length === 0 ? (
      <p className="muted small">{props.empty}</p>
    ) : (
      <ul className="task-list">
        {shown.map((i) => (
          <MyRow key={`${i.project.id}:${i.task.uid}`} item={i} today={props.today} multi={props.multi} onSave={props.onSave} onOpen={props.onOpen} />
        ))}
      </ul>
    );
  if (props.collapsed)
    return (
      <details className="tracking-card list-card">
        <summary className="card-head">
          <h3>
            {props.title} <span className="badge muted-badge">{props.items.length}</span>
          </h3>
        </summary>
        {list}
      </details>
    );
  return (
    <section className="tracking-card list-card">
      <header className="card-head">
        <h3>
          {props.title} <span className="badge muted-badge">{props.items.length}</span>
        </h3>
      </header>
      {list}
      {props.items.length > 8 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Ver menos' : `Ver las ${props.items.length}`}
        </button>
      )}
    </section>
  );
}

function MyRow({ item, today, multi, onSave, onOpen }: { item: Item; today: number; multi: boolean; onSave: (projectId: string, uid: number, value: number) => void; onOpen: (projectId: string, uid: number) => void }) {
  const { project, task, assignment } = item;
  const [text, setText] = useState(String(Math.round(task.percentComplete * 100)));
  useEffect(() => setText(String(Math.round(task.percentComplete * 100))), [task.percentComplete]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (!Number.isFinite(v) || text.trim() === '') return setText(String(Math.round(task.percentComplete * 100)));
    const value = Math.min(100, Math.max(0, v)) / 100;
    if (Math.abs(value - task.percentComplete) > 0.0001) onSave(project.id, task.uid, value);
  };
  const late = task.percentComplete < 1 && task.finish < today ? Math.round((today - task.finish) / DAY) : 0;
  return (
    <li className="mywork-row">
      <button className="task-link" onClick={() => onOpen(project.id, task.uid)} title="Abrir esta tarea en la vista Proyecto">
        <span className="task-id">{task.id}</span>
        <span className="task-name">{task.name}</span>
        <span className="task-meta">
          {multi ? `${project.name} · ` : ''}
          {formatDate(task.start)} → {formatDate(task.finish)}
          {late ? ` · venció hace ${late} d` : ''} · {hours(assignment.workHours)}
          {Math.abs(assignment.units - 1) > 0.001 ? ` al ${percent(assignment.units)}` : ''}
        </span>
      </button>
      <span className="mywork-progress">
        <input
          type="number"
          min={0}
          max={100}
          step={5}
          className="pct-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          aria-label={`Avance de ${task.name}, en porcentaje`}
          title="Avance real de la tarea (%). Se guarda al salir del campo o con Intro, y se deshace con Ctrl+Z en su proyecto."
        />
        <span aria-hidden>%</span>
        {task.percentComplete < 1 && (
          <button className="btn" onClick={() => onSave(project.id, task.uid, 1)} title="Marca la tarea al 100 %">
            Terminada
          </button>
        )}
      </span>
    </li>
  );
}
