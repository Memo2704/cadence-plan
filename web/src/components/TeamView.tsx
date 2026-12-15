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
        <span className="toolbar-group" role="group" aria-label="Weeks shown">
          <button className="btn icon" onClick={() => move(-4)} title="4 weeks earlier" aria-label="4 weeks earlier">
            <Icon name="left" />
          </button>
          <button className="btn" onClick={() => (setPick(null), setFrom(startOfWeek(Date.now())))} title="Starts at this week">
            This week
          </button>
          <button className="btn icon" onClick={() => move(4)} title="4 weeks later" aria-label="4 weeks later">
            <Icon name="right" />
          </button>
        </span>
        <span className="small">
          {formatDate(start)} – {formatDate(start + WEEKS * WEEK - DAY)}
        </span>
        {data?.dataStart != null && (
          <button className="btn ghost" onClick={() => (setPick(null), setFrom(startOfWeek(data.dataStart!)))} title="Jumps to the first week of the open plans">
            Go to the plans' start
          </button>
        )}
        <label className="inline-check" title="Hides whoever has no work in any of these weeks">
          <input type="checkbox" checked={onlyBusy} onChange={(e) => setOnlyBusy(e.target.checked)} /> Only people with work in these weeks
        </label>
      </div>

      <p className="muted small team-intro">
        Each person's load across all open plans, by week, as a share of what they can work according to their calendar and their
        capacity. The same person in several plans is matched by name. Scenarios do not count. Click a week to see its tasks.
      </p>

      {data && data.dataStart == null ? (
        <div className="not-available">
          <h2>No plans are open</h2>
          <p className="muted">Open one or more plans to see their people's load.</p>
          <button className="btn primary" onClick={onPortfolio}>Ir a Cartera</button>
        </div>
      ) : data && data.members.length === 0 ? (
        <div className="not-available">
          <h2>No people assigned</h2>
          <p className="muted">The open plans have no people. Add them in the People section.</p>
        </div>
      ) : (
        data && (
          <section className="tracking-card">
            <header className="card-head">
              <h3>Load by week</h3>
              <span className="legend" aria-label="Legend">
                <span><i className="load-key low" /> up to 50 %</span>
                <span><i className="load-key mid" /> 50–85 %</span>
                <span><i className="load-key high" /> 85–100 %</span>
                <span><i className="load-key over"><Icon name="alert" size={10} /></i> over 100 %: overallocated</span>
              </span>
            </header>
            {members.length === 0 ? (
              <p className="muted small">Nobody has work in these weeks.</p>
            ) : (
              <div className="team-scroll">
                <table className="team-grid">
                  <caption className="sr-only">Each person's weekly load, as a percentage of their capacity</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="team-name">Person</th>
                      {data.starts.map((s) => (
                        <th scope="col" key={s} className={s <= today && today < s + WEEK ? 'now' : undefined} title={`Week of ${formatDate(s)}`}>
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
                          <span className="muted small">{m.projects.length === 1 ? m.projects[0].projectName : `${m.projects.length} plans`}</span>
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
                                aria-label={`${m.name}, week of ${formatDate(data.starts[i])}: ${hours(w)} of ${hours(c)}${b === 'over' ? ', overallocated' : ''}`}
                                title={`${hours(w)} of ${hours(c)} available${m.projects.length > 1 ? `\n${m.projects.filter((p) => p.work[i] >= 0.05).map((p) => `${p.projectName}: ${hours(p.work[i])}`).join('\n')}` : ''}`}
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
          {member.name} · week of {formatDate(start)}
        </h3>
        <button className="btn ghost" onClick={props.onClose}>Close</button>
      </header>
      <p className="small team-summary">
        <strong>{hours(work)}</strong> of {hours(capacity)} available
        {over > 0.05 && (
          <span className="status-chip critical">
            <Icon name="alert" size={12} /> {hours(over)} too many
          </span>
        )}
        {shares.length > 1 && <span className="muted"> · {shares.map((p) => `${p.projectName}: ${hours(p.work[week])}`).join(' · ')}</span>}
      </p>
      {rows == null ? (
        <p className="muted small">Loading tasks…</p>
      ) : rows.length === 0 ? (
        <p className="muted small">No tasks this week.</p>
      ) : (
        <ul className="task-list">
          {rows.map((r) => (
            <li key={`${r.projectId}:${r.task.uid}`}>
              <button className="task-link" onClick={() => props.onOpenTask(r.projectId, r.task.uid)} title="Open this task in the Project view">
                <span className="task-id">{r.task.id}</span>
                <span className="task-name">{r.task.name}</span>
                <span className="task-meta">
                  {shares.length > 1 || member.projects.length > 1 ? `${r.projectName} · ` : ''}
                  {formatDate(r.task.start)} → {formatDate(r.task.finish)} · allocation {percent(r.units)} · {hours(r.hours)} in total
                  {r.task.percentComplete > 0 ? ` · ${percent(r.task.percentComplete)} done` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
