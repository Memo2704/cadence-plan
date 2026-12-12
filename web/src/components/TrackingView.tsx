import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Snapshot, type Task, type Tracking } from '../api';
import { Icon, type IconName } from '../icons';
import { DAY, formatDate, hours, toInputDate } from '../time';

/**
 * Tracking dashboard (D-32): where the plan stands at the status date. Work curves and earned
 * value come from the engine (GET /tracking); counts and lists from the snapshot. Every list
 * item opens the task in the project view.
 */

interface Props {
  snapshot: Snapshot;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  mutate: (job: () => Promise<Snapshot>) => Promise<boolean>;
  onOpenTask: (uid: number) => void;
  /** shown when the plan has tasks from Jira */
  onJiraRefresh?: () => void;
}

export type Status = 'good' | 'warning' | 'critical' | 'neutral';
const STATUS_ICON: Record<Status, IconName | null> = { good: 'check', warning: 'alert', critical: 'alert', neutral: null };
const STATUS_TEXT: Record<Status, string> = { good: 'En plazo', warning: 'Algo retrasado', critical: 'Retrasado', neutral: '' };
const pct = (v: number) => `${Math.round(v * 100)} %`;
const days = (ms: number) => Math.round(ms / DAY);
const signedDays = (d: number) => (d === 0 ? 'sin desvío' : `${d > 0 ? '+' : ''}${d} d`);

/** A task's expected share at {@code at}: linear in time between its dates (baseline when it has one). */
function expected(t: Task, at: number) {
  const s = t.baselineStart ?? t.start;
  const f = t.baselineFinish ?? t.finish;
  if (at >= f) return 1;
  if (at <= s) return 0;
  return (at - s) / (f - s);
}

/** weight: work when the plan has it, duration otherwise (plans without resources) */
const weightOf = (useWork: boolean) => (t: Task) => (useWork ? t.workHours : Math.max(t.duration, 0));

export function TrackingView({ snapshot, version, run, mutate, onOpenTask, onJiraRefresh }: Props) {
  const p = snapshot.project;
  const [data, setData] = useState<Tracking | null>(null);
  useEffect(() => {
    run(async () => setData(await api.tracking(p.id)));
  }, [p.id, version, run]);

  const status = p.statusDate ?? Date.now();
  const leaves = useMemo(() => snapshot.tasks.filter((t) => !t.summary), [snapshot.tasks]);
  const useWork = (data?.totalWork ?? 0) > 0;
  const weight = weightOf(useWork);
  const hasBaseline = snapshot.tasks.some((t) => t.baselineFinish);

  // progress: engine work when there is work, duration-weighted % complete otherwise
  const total = leaves.reduce((s, t) => s + weight(t), 0);
  const actual = useWork && data ? data.actualWork / data.totalWork : total ? leaves.reduce((s, t) => s + weight(t) * t.percentComplete, 0) / total : 0;
  const plannedToDate =
    useWork && data
      ? (hasBaseline && data.baselineWork > 0 ? data.baselineToDate / data.baselineWork : data.plannedToDate / data.totalWork)
      : total
        ? leaves.reduce((s, t) => s + weight(t) * expected(t, status), 0) / total
        : 0;
  const index = plannedToDate > 0 ? actual / plannedToDate : null;
  const indexStatus: Status = index == null ? 'neutral' : index >= 0.95 ? 'good' : index >= 0.8 ? 'warning' : 'critical';

  const baselineFinish = hasBaseline ? Math.max(...snapshot.tasks.map((t) => t.baselineFinish ?? 0)) : null;
  const finishSlip = baselineFinish ? days(p.finish - baselineFinish) : null;
  const overdue = leaves.filter((t) => t.percentComplete < 1 && t.finish < status && !t.milestone).sort((a, b) => a.finish - b.finish);
  const lateStart = leaves.filter((t) => t.percentComplete === 0 && t.start < status && t.finish >= status && !t.milestone).sort((a, b) => a.start - b.start);
  const soon = leaves
    .filter((t) => t.percentComplete < 1 && !t.milestone && ((t.start >= status && t.start < status + 14 * DAY) || (t.finish >= status && t.finish < status + 14 * DAY)))
    .sort((a, b) => a.start - b.start);
  const milestones = snapshot.tasks.filter((t) => t.milestone && t.percentComplete < 1).sort((a, b) => a.finish - b.finish);

  return (
    <div className="tracking scroll">
      <div className="toolbar tracking-bar">
        <label className="inline-field" title="El día al que se refiere el seguimiento («a fecha de…»). Lo que debería estar hecho y lo que está vencido se mide hasta esta fecha. Normalmente es hoy o el último día con avance registrado.">
          <span>Fecha de estado</span>
          <input
            type="date"
            value={toInputDate(status)}
            onChange={(e) => {
              if (!e.target.value) return;
              const d = Date.parse(`${e.target.value}T17:00:00Z`);
              mutate(() => api.updateProject(p.id, { statusDate: d }));
            }}
          />
        </label>
        <span className="muted small">
          Todo se calcula a esta fecha. {useWork ? 'El avance se pondera por trabajo (horas).' : 'El plan no tiene trabajo asignado: el avance se pondera por duración.'}
        </span>
        {onJiraRefresh && (
          <button
            className="btn tracking-jira"
            onClick={onJiraRefresh}
            title="Trae de Jira el estado y las horas cargadas de las incidencias que están en el plan y actualiza el avance de sus tareas. Muestra antes lo que va a cambiar. Solo lee de Jira."
          >
            <Icon name="refresh" size={14} /> Actualizar desde Jira…
          </button>
        )}
      </div>

      <section className="tiles" aria-label="Indicadores">
        <Tile
          label="Avance real"
          help="Cuánto del proyecto está hecho, según el % completado de cada tarea, pesado por sus horas. «Esperado» es cuánto debería estar hecho a la fecha de estado según el plan."
          value={pct(actual)} sub={`Esperado a la fecha: ${pct(plannedToDate)}${hasBaseline ? ' (línea base)' : ''}`} />
        <Tile
          label="Índice de plazo"
          help={'Avance real dividido por el esperado a la fecha.\n1,00 = al día · menos de 1 = atrasado (0,80 = se hizo el 80 % de lo previsto) · más de 1 = adelantado.'}
          value={index == null ? '—' : index.toFixed(2)}
          status={indexStatus}
          sub={index == null ? 'Aún no debería haber avance' : `Real ÷ esperado${data?.spi != null ? ` · SPI por costo ${data.spi.toFixed(2)}` : ''}`}
        />
        <Tile
          label="Fin previsto"
          help="Fecha en que terminará el proyecto según el plan actual, comparada con la de la línea base (el plan aprobado)."
          value={formatDate(p.finish)}
          status={finishSlip == null ? 'neutral' : finishSlip <= 0 ? 'good' : finishSlip <= 5 ? 'warning' : 'critical'}
          statusText={finishSlip == null ? undefined : finishSlip <= 0 ? 'En fecha' : `${finishSlip} d tarde`}
          sub={baselineFinish ? `Línea base: ${formatDate(baselineFinish)} · ${signedDays(finishSlip!)}` : 'Sin línea base para comparar'}
        />
        <Tile
          label="Vencidas sin terminar"
          help="Tareas cuyo fin ya pasó (antes de la fecha de estado) y que no están al 100 %. Pueden estar atrasadas o tener el avance sin actualizar."
          value={String(overdue.length)}
          status={overdue.length ? 'critical' : 'good'}
          statusText={overdue.length ? 'Revisar' : 'Ninguna'}
          sub={`${lateStart.length} deberían haber empezado`}
        />
        <Tile label="Trabajo" help="Horas ya trabajadas (según el avance registrado) frente al total de horas del plan." value={data ? hours(data.actualWork) : '—'} sub={data ? `de ${hours(data.totalWork)} planificadas` : ''} />
        {data?.cpi != null && <Tile label="Índice de costo (CPI)" help={'Valor del trabajo hecho dividido por lo que costó.\n1,00 = según presupuesto · menos de 1 = gastando más de lo previsto.'} value={data.cpi.toFixed(2)} sub="Valor ganado ÷ costo real" />}
      </section>

      {data && useWork && <SCurve data={data} />}

      <Phases snapshot={snapshot} status={status} weight={weight} onOpenTask={onOpenTask} />

      <div className="tracking-lists">
        <TaskList title="Vencidas sin terminar" empty="Nada vencido a la fecha de estado." tasks={overdue} date={(t) => t.finish} dateLabel="Fin" onOpen={onOpenTask} status={status} />
        <TaskList title="Deberían haber empezado" empty="Todo lo previsto ya empezó." tasks={lateStart} date={(t) => t.start} dateLabel="Inicio" onOpen={onOpenTask} status={status} />
        <TaskList title="Próximas 2 semanas" empty="Nada empieza ni termina en las próximas 2 semanas." tasks={soon} date={(t) => t.start} dateLabel="Inicio" onOpen={onOpenTask} status={status} />
        <TaskList title="Próximos hitos" empty="No quedan hitos pendientes." tasks={milestones} date={(t) => t.finish} dateLabel="Fecha" onOpen={onOpenTask} status={status} milestones />
      </div>
    </div>
  );
}

export function Tile(props: { label: string; help?: string; value: string; sub?: string; status?: Status; statusText?: string }) {
  const status = props.status ?? 'neutral';
  const icon = STATUS_ICON[status];
  return (
    <div className="tile">
      <span className={`tile-label${props.help ? ' help-label' : ''}`} title={props.help} tabIndex={props.help ? 0 : undefined}>{props.label}</span>
      <span className="tile-value">{props.value}</span>
      {status !== 'neutral' && (
        <span className={`status-chip ${status}`}>
          {icon && <Icon name={icon} size={12} />} {props.statusText ?? STATUS_TEXT[status]}
        </span>
      )}
      {props.sub && <span className="tile-sub">{props.sub}</span>}
    </div>
  );
}

const SERIES = [
  { key: 'planned', label: 'Plan actual', cls: 's1' },
  { key: 'baseline', label: 'Línea base', cls: 's2' },
  { key: 'actual', label: 'Real', cls: 's3' },
] as const;

/** Cumulative work as % of the plan's total: the classic S curve. One axis, three series. */
function SCurve({ data }: { data: Tracking }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const box = useRef<SVGSVGElement>(null);
  const W = 900, H = 260, L = 44, R = 96, T = 12, B = 28;
  const pts = data.curve;
  const hasBaseline = data.baselineWork > 0;
  const totalRef = data.totalWork || 1;
  const t0 = pts.length ? pts[0].date - (pts.length > 1 ? pts[1].date - pts[0].date : DAY) : 0;
  const t1 = pts.length ? pts[pts.length - 1].date : 1;
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  // baseline as a share of its own total, so both curves end at 100 %
  const yOf = (v: number, ref: number) => T + (1 - Math.min(1.15, v / (ref || 1))) * ((H - T - B) / 1.15);
  const share = (key: 'planned' | 'baseline' | 'actual', v: number) => (key === 'baseline' ? v / (data.baselineWork || 1) : v / totalRef);
  const path = (key: 'planned' | 'baseline' | 'actual') => {
    const ref = key === 'baseline' ? data.baselineWork : totalRef;
    let d = `M${x(t0)},${yOf(0, ref)}`;
    for (const p of pts) {
      const v = p[key];
      if (v == null) break;
      d += ` L${x(p.date)},${yOf(v, ref)}`;
    }
    return d;
  };
  const lastActual = [...pts].reverse().find((p) => p.actual != null);
  const statusX = data.statusDate > t0 && data.statusDate < t1 ? x(data.statusDate) : null;
  const months = useMemo(() => {
    const out: number[] = [];
    const d = new Date(t0);
    let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const stepMonths = (t1 - t0) / DAY > 400 ? 3 : 1;
    while (t < t1) {
      out.push(t);
      const m = new Date(t);
      t = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + stepMonths, 1);
    }
    return out;
  }, [t0, t1]);
  const fmtM = new Intl.DateTimeFormat('es', { timeZone: 'UTC', month: 'short', year: '2-digit' });

  const ends: { cls: string; label: string; y: number }[] = [];
  const endY = (key: 'planned' | 'baseline' | 'actual', p: (typeof pts)[number] | undefined) =>
    p && p[key] != null ? yOf(p[key]!, key === 'baseline' ? data.baselineWork : totalRef) : null;
  const yp = endY('planned', pts[pts.length - 1]);
  if (yp != null) ends.push({ cls: 's1', label: 'Plan actual', y: yp });
  const yb = hasBaseline ? endY('baseline', pts[pts.length - 1]) : null;
  if (yb != null) ends.push({ cls: 's2', label: 'Línea base', y: yb + (yp != null && Math.abs(yb - yp) < 12 ? 12 : 0) });

  const onMove = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(x(pts[i].date) - px) < Math.abs(x(pts[best].date) - px)) best = i;
    setHover(best);
  };
  const h = hover != null ? pts[hover] : null;

  return (
    <section className="tracking-card">
      <header className="card-head">
        <h3 className="help-label" title={'Horas de trabajo acumuladas a lo largo del tiempo: cómo debería avanzar el proyecto y cómo avanza.\nSi la línea «Real» queda por debajo de la del plan en la fecha de estado, el proyecto va atrasado.'}>
          Curva S · trabajo acumulado
        </h3>
        <div className="legend" aria-label="Leyenda">
          {SERIES.filter((s) => s.key !== 'baseline' || hasBaseline).map((s) => (
            <span key={s.key}>
              <i className={`key ${s.cls}`} /> {s.label}
            </span>
          ))}
          <span>
            <i className="key status" /> Fecha de estado
          </span>
        </div>
        <button className="btn ghost" onClick={() => setTable(!table)} aria-expanded={table}>
          {table ? 'Ver gráfico' : 'Ver tabla'}
        </button>
      </header>
      {data.baselineEstimated && hasBaseline && (
        <p className="muted small">La línea base de este archivo tiene fechas pero no trabajo por periodo: su curva se estima repartiendo el trabajo de cada tarea entre sus fechas de línea base.</p>
      )}
      {table ? (
        <div className="curve-table scroll">
          <table>
            <thead>
              <tr>
                <th>Hasta</th>
                <th>Plan actual</th>
                {hasBaseline && <th>Línea base</th>}
                <th>Real</th>
              </tr>
            </thead>
            <tbody>
              {pts.map((p) => (
                <tr key={p.date}>
                  <td>{formatDate(p.date)}</td>
                  <td>{hours(p.planned)} · {pct(share('planned', p.planned))}</td>
                  {hasBaseline && <td>{hours(p.baseline)} · {pct(share('baseline', p.baseline))}</td>}
                  <td>{p.actual == null ? '—' : `${hours(p.actual)} · ${pct(share('actual', p.actual))}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="curve-wrap">
          <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="curve" role="img" aria-label="Curva S de trabajo acumulado" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line className="grid" x1={L} x2={W - R} y1={yOf(v, 1)} y2={yOf(v, 1)} />
                <text className="axis" x={L - 6} y={yOf(v, 1) + 4} textAnchor="end">{Math.round(v * 100)} %</text>
              </g>
            ))}
            {months.map((m) => (
              <text key={m} className="axis" x={x(m)} y={H - 8} textAnchor="middle">{fmtM.format(m).replace('.', '')}</text>
            ))}
            {statusX != null && <line className="status-line" x1={statusX} x2={statusX} y1={T} y2={H - B} />}
            {hasBaseline && <path className="series s2" d={path('baseline')} />}
            <path className="series s1" d={path('planned')} />
            {lastActual && <path className="series s3" d={path('actual')} />}
            {lastActual && <circle className="dot s3" cx={x(lastActual.date)} cy={yOf(lastActual.actual!, totalRef)} r={4.5} />}
            {ends.map((e) => (
              <g key={e.label}>
                <line className={`leader ${e.cls}`} x1={W - R + 4} x2={W - R + 12} y1={e.y} y2={e.y} />
                <text className="end-label" x={W - R + 16} y={e.y + 4}>{e.label}</text>
              </g>
            ))}
            {lastActual && (
              <text className="end-label" x={x(lastActual.date) + 8} y={yOf(lastActual.actual!, totalRef) + (lastActual.actual! < lastActual.planned ? 16 : -8)}>
                Real {pct(share('actual', lastActual.actual!))}
              </text>
            )}
            {h && <line className="crosshair" x1={x(h.date)} x2={x(h.date)} y1={T} y2={H - B} />}
          </svg>
          {h && (
            <div className="curve-tip" style={{ left: `${(x(h.date) / W) * 100}%` }} role="status">
              <strong>Hasta el {formatDate(h.date)}</strong>
              <span><i className="key s1" /> Plan actual {pct(share('planned', h.planned))} · {hours(h.planned)}</span>
              {hasBaseline && <span><i className="key s2" /> Línea base {pct(share('baseline', h.baseline))}</span>}
              {h.actual != null && <span><i className="key s3" /> Real {pct(share('actual', h.actual))} · {hours(h.actual)}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Each phase: real progress against what was expected by the status date, and its finish slip. */
function Phases({ snapshot, status, weight, onOpenTask }: { snapshot: Snapshot; status: number; weight: (t: Task) => number; onOpenTask: (uid: number) => void }) {
  const tasks = snapshot.tasks;
  const roots = tasks.filter((t) => t.level === 0);
  const offset = roots.length === 1 && roots[0].summary ? 1 : 0;
  const phases = tasks.filter((t) => t.level === offset && (t.summary || offset === 0));
  if (phases.length < 2) return null;
  const childrenOf = new Map<number, Task[]>();
  for (const t of tasks) if (t.parentUid != null) childrenOf.set(t.parentUid, [...(childrenOf.get(t.parentUid) ?? []), t]);
  const leavesOf = (t: Task): Task[] => (t.summary ? (childrenOf.get(t.uid) ?? []).flatMap(leavesOf) : [t]);
  return (
    <section className="tracking-card">
      <header className="card-head">
        <h3 className="help-label" title="Cada fase (tarea resumen de primer nivel) con su avance real y una marca en lo que debería llevar hecho a la fecha de estado. Desvío: días que su fin se aparta de la línea base.">Avance por fase</h3>
        <div className="legend">
          <span><i className="key s3" /> Real</span>
          <span><i className="key tick-key" /> Esperado a la fecha</span>
        </div>
      </header>
      <table className="phase-table">
        <thead>
          <tr>
            <th>Fase</th>
            <th className="bar-col">Avance</th>
            <th>Fin</th>
            <th>Desvío</th>
          </tr>
        </thead>
        <tbody>
          {phases.map((ph) => {
            const leaves = leavesOf(ph);
            const w = leaves.reduce((s, t) => s + weight(t), 0);
            const real = w ? leaves.reduce((s, t) => s + weight(t) * t.percentComplete, 0) / w : ph.percentComplete;
            const exp = w ? leaves.reduce((s, t) => s + weight(t) * expected(t, status), 0) / w : expected(ph, status);
            const slip = ph.baselineFinish ? days(ph.finish - ph.baselineFinish) : null;
            const behind = exp - real;
            const st: Status = real >= 1 ? 'good' : behind > 0.15 ? 'critical' : behind > 0.05 ? 'warning' : 'good';
            return (
              <tr key={ph.uid}>
                <td>
                  <button className="link-btn" onClick={() => onOpenTask(ph.uid)}>{ph.name}</button>
                </td>
                <td className="bar-col">
                  <div className="meter" title={`Real ${pct(real)} · esperado ${pct(exp)}`}>
                    <div className="meter-fill" style={{ width: `${Math.min(100, real * 100)}%` }} />
                    {exp > 0 && exp < 1 && <div className="meter-expected" style={{ left: `${exp * 100}%` }} />}
                  </div>
                  <span className="meter-text">
                    {pct(real)} <span className="muted">/ {pct(exp)}</span>
                    {st !== 'good' && (
                      <span className={`status-chip ${st}`}>
                        <Icon name="alert" size={12} /> {st === 'critical' ? 'Retrasada' : 'Algo retrasada'}
                      </span>
                    )}
                  </span>
                </td>
                <td>{formatDate(ph.finish)}</td>
                <td className={slip && slip > 0 ? 'late' : ''}>{slip == null ? '—' : signedDays(slip)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function TaskList(props: {
  title: string;
  empty: string;
  tasks: Task[];
  date: (t: Task) => number;
  dateLabel: string;
  status: number;
  milestones?: boolean;
  onOpen: (uid: number) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? props.tasks : props.tasks.slice(0, 8);
  return (
    <section className="tracking-card list-card">
      <header className="card-head">
        <h3>
          {props.title} <span className="badge muted-badge">{props.tasks.length}</span>
        </h3>
      </header>
      {props.tasks.length === 0 ? (
        <p className="muted small">{props.empty}</p>
      ) : (
        <ul className="task-list">
          {shown.map((t) => {
            const slip = props.milestones && t.baselineFinish ? days(t.finish - t.baselineFinish) : null;
            const late = !props.milestones && props.date(t) < props.status ? days(props.status - props.date(t)) : null;
            return (
              <li key={t.uid}>
                <button className="task-link" onClick={() => props.onOpen(t.uid)} title="Abrir esta tarea en la vista Proyecto">
                  <span className="task-id">{t.id}</span>
                  <span className="task-name">{t.name}</span>
                  <span className="task-meta">
                    {props.dateLabel} {formatDate(props.date(t))}
                    {late ? ` · hace ${late} d` : ''}
                    {slip ? ` · ${signedDays(slip)} vs LB` : ''}
                    {!props.milestones && t.percentComplete > 0 ? ` · ${pct(t.percentComplete)}` : ''}
                    {t.resourceNames ? ` · ${t.resourceNames}` : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {props.tasks.length > 8 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Ver menos' : `Ver las ${props.tasks.length}`}
        </button>
      )}
    </section>
  );
}
