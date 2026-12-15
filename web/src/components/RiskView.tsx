import { useEffect, useMemo, useState } from 'react';
import { api, type Overallocation, type Snapshot, type Task } from '../api';
import { Icon } from '../icons';
import { DAY, HOUR, formatDate, percent, startOfDay } from '../time';
import { type Status, Tile } from './TrackingView';

/**
 * Riesgo (D-36): the schedule's weak points, computed from the plan itself at the status date.
 * The engine has no risk register (D-11), so this is not one: each check is a rule over the
 * tasks (deadlines, delays, the critical path, overallocation, missing links…) and lists the
 * tasks it finds. Every task opens in the project view.
 */

type Level = 'critical' | 'warning' | 'info';
const LEVEL_TEXT: Record<Level, string> = { critical: 'Alto', warning: 'Medio', info: 'Bajo' };
const LEVEL_ORDER: Level[] = ['critical', 'warning', 'info'];

interface Check {
  id: string;
  level: Level;
  title: string;
  help: string;
  tasks: Task[];
  meta: (t: Task) => string;
  /** why the check does not apply to this plan (no baseline, no resources) */
  notApplicable?: string;
}

/** constraints that pin a date: must start/finish on, start/finish no later than */
const HARD_CONSTRAINTS = new Set([2, 3, 5, 7]);

interface Props {
  snapshot: Snapshot;
  version: number;
  onOpenTask: (uid: number) => void;
}

export function RiskView({ snapshot, version, onOpenTask }: Props) {
  const p = snapshot.project;
  const [overalloc, setOveralloc] = useState<Overallocation | null>(null);
  useEffect(() => {
    let live = true;
    api.overallocations(p.id).then((o) => live && setOveralloc(o)).catch(() => live && setOveralloc(null));
    return () => {
      live = false;
    };
  }, [p.id, version]);

  const status = p.statusDate ?? Date.now();
  const checks = useMemo(() => {
    const workDay = (p.hoursPerDay || 8) * HOUR;
    const workDays = (ms: number) => Math.round((ms / workDay) * 10) / 10;
    const days = (ms: number) => Math.round(ms / DAY);
    const byUid = new Map(snapshot.tasks.map((t) => [t.uid, t]));
    const leaves = snapshot.tasks.filter((t) => !t.summary);
    const pending = leaves.filter((t) => t.percentComplete < 1);
    const succ = new Set<number>();
    for (const t of snapshot.tasks) for (const l of t.predecessors) succ.add(l.predecessorUid);
    // a link on a phase counts for the tasks inside it
    const linked = (t: Task, pred: boolean) => {
      for (let x: Task | undefined = t; x; x = x.parentUid != null ? byUid.get(x.parentUid) : undefined)
        if (pred ? x.predecessors.length > 0 : succ.has(x.uid)) return true;
      return false;
    };
    const hasBaseline = snapshot.tasks.some((t) => t.baselineFinish != null);
    const usesResources = snapshot.resources.some((r) => r.type === 'work');
    const flagged = new Set(overalloc?.taskUids ?? []);
    const startDay = startOfDay(p.start), finishDay = startOfDay(p.finish);

    const list: Check[] = [
      {
        id: 'deadline',
        level: 'critical',
        title: 'Terminan después de su fecha límite',
        help: 'Tareas y fases con fecha límite cuyo fin previsto es posterior a ella.',
        // phases too: an epic's phase keeps the date promised for its placeholder (D-43)
        tasks: snapshot.tasks.filter((t) => t.percentComplete < 1 && t.deadline != null && t.finish > t.deadline).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Fin ${formatDate(t.finish)} · límite ${formatDate(t.deadline)} · ${days(t.finish - (t.deadline ?? 0))} d después`,
      },
      {
        id: 'overdue',
        level: 'critical',
        title: 'Vencidas sin terminar',
        help: 'Su fin ya pasó (antes de la fecha de estado) y no están al 100 %. Están atrasadas o les falta actualizar el avance.',
        tasks: pending.filter((t) => t.finish < status).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Fin ${formatDate(t.finish)} · hace ${days(status - t.finish)} d · ${percent(t.percentComplete)} hecho`,
      },
      {
        id: 'slipped',
        level: 'warning',
        title: 'Se movieron frente a la línea base',
        help: 'Terminan al menos un día después de lo aprobado en la línea base.',
        tasks: pending.filter((t) => t.baselineFinish != null && t.finish - t.baselineFinish >= DAY).sort((a, b) => b.finish - (b.baselineFinish ?? 0) - (a.finish - (a.baselineFinish ?? 0))),
        meta: (t) => `+${days(t.finish - (t.baselineFinish ?? 0))} d · línea base ${formatDate(t.baselineFinish)}${t.critical ? ' · crítica' : ''}`,
        notApplicable: hasBaseline ? undefined : 'El plan no tiene línea base.',
      },
      {
        id: 'overallocated',
        level: 'warning',
        title: 'Con recursos sobreasignados',
        help: 'Alguna de sus personas tiene más trabajo del que puede hacer en esos días. Se resuelve redistribuyendo (vista Proyecto → Redistribución).',
        tasks: pending.filter((t) => flagged.has(t.uid)).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}${t.resourceNames ? ` · ${t.resourceNames}` : ''}`,
        notApplicable: usesResources ? undefined : 'El plan no asigna personas.',
      },
      {
        id: 'critical',
        level: 'warning',
        title: 'En la ruta crítica',
        help: 'No tienen margen: cualquier retraso en ellas retrasa el fin del proyecto.',
        tasks: pending.filter((t) => t.critical && !t.milestone).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}${t.resourceNames ? ` · ${t.resourceNames}` : ''}`,
      },
      {
        id: 'unassigned',
        level: 'warning',
        title: 'Sin persona asignada',
        help: 'Tareas con duración que nadie tiene asignadas: su trabajo no se cuenta en la carga de nadie.',
        tasks: pending.filter((t) => !t.milestone && t.duration > 0 && !t.resourceNames).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}`,
        notApplicable: usesResources ? undefined : 'El plan no asigna personas.',
      },
      {
        id: 'nearCritical',
        level: 'info',
        title: 'Casi críticas (menos de 3 días de margen)',
        help: 'Un retraso pequeño las vuelve críticas y mueve el fin del proyecto.',
        tasks: pending.filter((t) => !t.critical && !t.milestone && t.totalSlack > 0 && t.totalSlack < 3 * workDay).sort((a, b) => a.totalSlack - b.totalSlack),
        meta: (t) => `Margen ${workDays(t.totalSlack).toLocaleString('es')} d · fin ${formatDate(t.finish)}`,
      },
      {
        id: 'noPredecessor',
        level: 'info',
        title: 'Sin predecesoras',
        help: 'Su inicio no depende de ninguna otra tarea (salvo las que empiezan con el proyecto). Si algo anterior se atrasa, estas no se mueven y el plan parece mejor de lo que es.',
        tasks: leaves.filter((t) => !linked(t, true) && startOfDay(t.start) > startDay).sort((a, b) => a.start - b.start),
        meta: (t) => `Inicio ${formatDate(t.start)}`,
      },
      {
        id: 'noSuccessor',
        level: 'info',
        title: 'Sin sucesoras',
        help: 'Nada depende de ellas (salvo las que terminan con el proyecto). Si se atrasan, el fin del proyecto no lo refleja.',
        tasks: leaves.filter((t) => !linked(t, false) && startOfDay(t.finish) < finishDay).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Fin ${formatDate(t.finish)}`,
      },
      {
        id: 'constraints',
        level: 'info',
        title: 'Con fecha fijada por una restricción',
        help: '«Debe comenzar/finalizar el» o «No comenzar/finalizar después del»: el motor no las mueve aunque sus predecesoras se atrasen.',
        tasks: pending.filter((t) => HARD_CONSTRAINTS.has(t.constraintType)).sort((a, b) => a.start - b.start),
        meta: (t) => `${t.constraintText ?? 'Restricción'} · ${formatDate(t.start)} → ${formatDate(t.finish)}`,
      },
      {
        id: 'long',
        level: 'info',
        title: 'Muy largas (más de 20 días laborables)',
        help: 'Son difíciles de seguir: el avance se ve tarde. Conviene dividirlas en tareas más cortas.',
        tasks: pending.filter((t) => !t.milestone && t.duration > 20 * workDay).sort((a, b) => b.duration - a.duration),
        meta: (t) => `${workDays(t.duration).toLocaleString('es')} d laborables`,
      },
    ];
    return list;
  }, [snapshot, overalloc, status, p.hoursPerDay, p.start, p.finish]);

  const found = checks.filter((c) => !c.notApplicable && c.tasks.length > 0);
  const passed = checks.filter((c) => !c.notApplicable && c.tasks.length === 0);
  const skipped = checks.filter((c) => c.notApplicable);
  const countAt = (level: Level) => new Set(found.filter((c) => c.level === level).flatMap((c) => c.tasks.map((t) => t.uid))).size;
  const tile = (level: Level, label: string, help: string) => {
    const n = countAt(level);
    const st: Status = n === 0 ? 'good' : level === 'critical' ? 'critical' : level === 'warning' ? 'warning' : 'neutral';
    const names = found.filter((c) => c.level === level).map((c) => c.title);
    return <Tile label={label} help={help} value={String(n)} status={st} statusText={n === 0 ? 'Ninguno' : level === 'critical' ? 'Atender ya' : 'Vigilar'} sub={n ? `${names.length} ${names.length === 1 ? 'tipo' : 'tipos'} de riesgo` : 'tareas afectadas'} />;
  };

  return (
    <div className="tracking risk scroll">
      <p className="muted small team-intro">
        Puntos débiles del cronograma, calculados a partir del plan a la fecha de estado ({formatDate(status)}). No es un registro de riesgos: el motor no los
        modela. Cada tarea se abre en la vista Proyecto.
        {p.statusDate == null && ' El plan no tiene fecha de estado, así que se usa hoy: cámbiala en Seguimiento si el avance está registrado a otra fecha.'}
      </p>
      <section className="tiles" aria-label="Resumen de riesgos">
        {tile('critical', 'Riesgo alto', 'Tareas que ya incumplen: fechas límite o vencidas sin terminar.')}
        {tile('warning', 'Riesgo medio', 'Tareas que pueden retrasar el proyecto: desvíos frente a la línea base, sobreasignación, ruta crítica, sin persona.')}
        {tile('info', 'Riesgo bajo', 'Debilidades del plan: poco margen, tareas sin vínculos, fechas fijadas o tareas muy largas.')}
      </section>

      <div className="risk-list">
        {LEVEL_ORDER.flatMap((level) => found.filter((c) => c.level === level)).map((c) => (
          <RiskCard key={c.id} check={c} onOpen={onOpenTask} />
        ))}
      </div>

      {(passed.length > 0 || skipped.length > 0) && (
        <section className="tracking-card">
          <header className="card-head">
            <h3>Sin problemas</h3>
          </header>
          <ul className="risk-passed">
            {passed.map((c) => (
              <li key={c.id}>
                <Icon name="check" size={14} /> {c.title}: ninguna
              </li>
            ))}
            {skipped.map((c) => (
              <li key={c.id} className="muted">
                <Icon name="minus" size={14} /> {c.title}: no aplica. {c.notApplicable}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function RiskCard({ check, onOpen }: { check: Check; onOpen: (uid: number) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? check.tasks : check.tasks.slice(0, 6);
  return (
    <section className={`tracking-card risk-card ${check.level}`}>
      <header className="card-head">
        <h3>
          <span className={`status-chip ${check.level === 'info' ? 'info' : check.level}`}>
            <Icon name={check.level === 'info' ? 'minus' : 'alert'} size={12} /> {LEVEL_TEXT[check.level]}
          </span>
          {check.title} <span className="badge muted-badge">{check.tasks.length}</span>
        </h3>
      </header>
      <p className="muted small">{check.help}</p>
      <ul className="task-list">
        {shown.map((t) => (
          <li key={t.uid}>
            <button className="task-link" onClick={() => onOpen(t.uid)} title="Abrir esta tarea en la vista Proyecto">
              <span className="task-id">{t.id}</span>
              <span className="task-name">{t.name}</span>
              <span className="task-meta">{check.meta(t)}</span>
            </button>
          </li>
        ))}
      </ul>
      {check.tasks.length > 6 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Ver menos' : `Ver las ${check.tasks.length}`}
        </button>
      )}
    </section>
  );
}
