import { useEffect, useState } from 'react';
import { api, type Task, type TeamLoad, type TeamMember } from '../api';
import { Icon } from '../icons';
import { DAY, formatDate, formatDayMonth, hours, percent, startOfWeek } from '../time';

/**
 * Mi equipo (D-36): each person's work per week in every open plan, as a share of what they can
 * work. Built from the engine's work distribution (GET /team); a week opens the tasks behind it.
 */

const WEEK = 7 * DAY;
const WEEKS = 12;

type Band = 'none' | 'low' | 'mid' | 'high' | 'over';

function band(work: number, capacity: number): Band {
  if (work < 0.05) return 'none';
  if (capacity <= 0) return 'over';
  const r = work / capacity;
  return r > 1.005 ? 'over' : r > 0.85 ? 'high' : r > 0.5 ? 'mid' : 'low';
}

const loadText = (work: number, capacity: number) => (work < 0.05 ? '' : capacity > 0 ? `${Math.round((work / capacity) * 100)} %` : hours(work));

interface Props {
  /** ids of the open plans: the view reloads when one opens or closes */
  openKey: string;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  onOpenTask: (projectId: string, uid: number) => void;
  onPortfolio: () => void;
}

export function TeamView({ openKey, version, run, onOpenTask, onPortfolio }: Props) {
  const [from, setFrom] = useState<number | null>(null);
  const [data, setData] = useState<TeamLoad | null>(null);
  const [pick, setPick] = useState<{ name: string; week: number } | null>(null);
  const [onlyBusy, setOnlyBusy] = useState(false);
  const start = from ?? startOfWeek(Date.now());

  useEffect(() => {
    let live = true;
    run(async () => {
      const d = await api.team(start, start + WEEKS * WEEK, WEEK);
      if (!live) return;
      // first visit: if the open plans have no work in these weeks, start where they do
      if (from == null && d.dataStart != null && d.dataFinish != null && (d.dataFinish < start || d.dataStart >= start + WEEKS * WEEK)) {
        setFrom(startOfWeek(d.dataStart));
        return;
      }
      setData(d);
    });
    return () => {
      live = false;
    };
  }, [start, from, openKey, version, run]);

  const move = (weeks: number) => {
    setPick(null);
    setFrom(start + weeks * WEEK);
  };
  const today = Date.now();
  const members = (data?.members ?? []).filter((m) => !onlyBusy || m.work.some((w) => w >= 0.05));
  const picked = pick && data ? data.members.find((m) => m.name === pick.name) : undefined;

  return (
    <div className="tracking team scroll">
      <div className="toolbar tracking-bar">
        <span className="toolbar-group" role="group" aria-label="Semanas que se muestran">
          <button className="btn icon" onClick={() => move(-4)} title="4 semanas antes" aria-label="4 semanas antes">
            <Icon name="left" />
          </button>
          <button className="btn" onClick={() => (setPick(null), setFrom(startOfWeek(Date.now())))} title="Empieza en la semana de hoy">
            Esta semana
          </button>
          <button className="btn icon" onClick={() => move(4)} title="4 semanas después" aria-label="4 semanas después">
            <Icon name="right" />
          </button>
        </span>
        <span className="small">
          {formatDate(start)} – {formatDate(start + WEEKS * WEEK - DAY)}
        </span>
        {data?.dataStart != null && (
          <button className="btn ghost" onClick={() => (setPick(null), setFrom(startOfWeek(data.dataStart!)))} title="Salta a la primera semana de los proyectos abiertos">
            Ir al inicio de los proyectos
          </button>
        )}
        <label className="inline-check" title="Oculta a quien no tiene trabajo en ninguna de estas semanas">
          <input type="checkbox" checked={onlyBusy} onChange={(e) => setOnlyBusy(e.target.checked)} /> Solo con trabajo en estas semanas
        </label>
      </div>

      <p className="muted small team-intro">
        Carga de cada persona en todos los proyectos abiertos, por semana, como parte de lo que puede trabajar según su calendario y su
        capacidad. Una misma persona en varios proyectos se reconoce por su nombre. Los escenarios no cuentan. Pulsa una semana para ver sus tareas.
      </p>

      {data && data.dataStart == null ? (
        <div className="not-available">
          <h2>No hay proyectos abiertos</h2>
          <p className="muted">Abre uno o varios proyectos para ver la carga de su gente.</p>
          <button className="btn primary" onClick={onPortfolio}>Ir a Cartera</button>
        </div>
      ) : data && data.members.length === 0 ? (
        <div className="not-available">
          <h2>Sin personas asignadas</h2>
          <p className="muted">Los proyectos abiertos no tienen recursos de trabajo. Añádelos en la sección Recursos.</p>
        </div>
      ) : (
        data && (
          <section className="tracking-card">
            <header className="card-head">
              <h3>Carga por semana</h3>
              <span className="legend" aria-label="Leyenda">
                <span><i className="load-key low" /> hasta 50 %</span>
                <span><i className="load-key mid" /> 50–85 %</span>
                <span><i className="load-key high" /> 85–100 %</span>
                <span><i className="load-key over"><Icon name="alert" size={10} /></i> más de 100 %: sobreasignada</span>
              </span>
            </header>
            {members.length === 0 ? (
              <p className="muted small">Nadie tiene trabajo en estas semanas.</p>
            ) : (
              <div className="team-scroll">
                <table className="team-grid">
                  <caption className="sr-only">Carga semanal de cada persona, en porcentaje de su capacidad</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="team-name">Persona</th>
                      {data.starts.map((s) => (
                        <th scope="col" key={s} className={s <= today && today < s + WEEK ? 'now' : undefined} title={`Semana del ${formatDate(s)}`}>
                          {formatDayMonth(s)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.name}>
                        <th scope="row" className="team-name">
                          <span className="team-person">{m.name}</span>
                          <span className="muted small">{m.projects.length === 1 ? m.projects[0].projectName : `${m.projects.length} proyectos`}</span>
                        </th>
                        {m.work.map((w, i) => {
                          const c = m.capacity[i];
                          const b = band(w, c);
                          const selected = pick?.name === m.name && pick.week === i;
                          return (
                            <td key={i}>
                              <button
                                className={`load-cell ${b}${selected ? ' selected' : ''}`}
                                aria-pressed={selected}
                                aria-label={`${m.name}, semana del ${formatDate(data.starts[i])}: ${hours(w)} de ${hours(c)}${b === 'over' ? ', sobreasignada' : ''}`}
                                title={`${hours(w)} de ${hours(c)} disponibles${m.projects.length > 1 ? `\n${m.projects.filter((p) => p.work[i] >= 0.05).map((p) => `${p.projectName}: ${hours(p.work[i])}`).join('\n')}` : ''}`}
                                onClick={() => setPick(selected ? null : { name: m.name, week: i })}
                              >
                                {b === 'over' && <Icon name="alert" size={11} />}
                                {loadText(w, c)}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )
      )}

      {picked && data && pick && (
        <WeekDetail
          member={picked}
          week={pick.week}
          start={data.starts[pick.week]}
          end={data.ends[pick.week]}
          version={version}
          onOpenTask={onOpenTask}
          onClose={() => setPick(null)}
        />
      )}
    </div>
  );
}

interface Row {
  projectId: string;
  projectName: string;
  task: Task;
  units: number;
  hours: number;
}

/** The tasks behind one person's week: their assignments that overlap it, in every plan. */
function WeekDetail(props: { member: TeamMember; week: number; start: number; end: number; version: number; onOpenTask: (projectId: string, uid: number) => void; onClose: () => void }) {
  const { member, week, start, end, version } = props;
  const [rows, setRows] = useState<Row[] | null>(null);
  const shares = member.projects.filter((p) => p.work[week] >= 0.05);
  const key = shares.map((p) => `${p.projectId}:${p.resourceUid}`).join(',');

  useEffect(() => {
    let live = true;
    setRows(null);
    Promise.all(shares.map(async (p) => ({ p, s: await api.snapshot(p.projectId) })))
      .then((list) => {
        if (!live) return;
        const out: Row[] = [];
        for (const { p, s } of list) {
          const byUid = new Map(s.tasks.map((t) => [t.uid, t]));
          for (const a of s.assignments) {
            const t = a.resourceUid === p.resourceUid ? byUid.get(a.taskUid) : undefined;
            if (t && !t.summary && t.start < end && t.finish > start)
              out.push({ projectId: p.projectId, projectName: p.projectName, task: t, units: a.units, hours: a.workHours });
          }
        }
        out.sort((x, y) => x.task.start - y.task.start);
        setRows(out);
      })
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, start, end, version]);

  const work = member.work[week];
  const capacity = member.capacity[week];
  const over = work - capacity;
  return (
    <section className="tracking-card" aria-live="polite">
      <header className="card-head">
        <h3>
          {member.name} · semana del {formatDate(start)}
        </h3>
        <button className="btn ghost" onClick={props.onClose}>Cerrar</button>
      </header>
      <p className="small team-summary">
        <strong>{hours(work)}</strong> de {hours(capacity)} disponibles
        {over > 0.05 && (
          <span className="status-chip critical">
            <Icon name="alert" size={12} /> {hours(over)} de más
          </span>
        )}
        {shares.length > 1 && <span className="muted"> · {shares.map((p) => `${p.projectName}: ${hours(p.work[week])}`).join(' · ')}</span>}
      </p>
      {rows == null ? (
        <p className="muted small">Cargando tareas…</p>
      ) : rows.length === 0 ? (
        <p className="muted small">Sin tareas esta semana.</p>
      ) : (
        <ul className="task-list">
          {rows.map((r) => (
            <li key={`${r.projectId}:${r.task.uid}`}>
              <button className="task-link" onClick={() => props.onOpenTask(r.projectId, r.task.uid)} title="Abrir esta tarea en la vista Proyecto">
                <span className="task-id">{r.task.id}</span>
                <span className="task-name">{r.task.name}</span>
                <span className="task-meta">
                  {shares.length > 1 || member.projects.length > 1 ? `${r.projectName} · ` : ''}
                  {formatDate(r.task.start)} → {formatDate(r.task.finish)} · dedicación {percent(r.units)} · {hours(r.hours)} en total
                  {r.task.percentComplete > 0 ? ` · ${percent(r.task.percentComplete)} hecho` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
