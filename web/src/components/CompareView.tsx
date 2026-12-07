import { useEffect, useMemo, useState } from 'react';
import { api, type Comparison, type Snapshot, type TaskDelta } from '../api';
import { Icon } from '../icons';
import { DAY, formatDate, hours, money } from '../time';

interface Props {
  snapshot: Snapshot;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  onShowGantt: () => void;
  onAdopt: () => void;
  onDiscard: () => void;
  /** the assistant's proposals are applied and discarded through the assistant */
  adoptLabel?: string;
  discardLabel?: string;
}

const STATUS: Record<TaskDelta['status'], string> = { same: 'Igual', changed: 'Cambia', added: 'Nueva', removed: 'Quitada' };

/** Calendar days between two dates, signed ("+12 d"). */
function delta(a: number | null, b: number | null) {
  if (a == null || b == null) return null;
  return Math.round((b - a) / DAY);
}
const signed = (d: number | null) => (d == null ? '' : d === 0 ? '0 d' : `${d > 0 ? '+' : '−'}${Math.abs(d)} d`);

/** A scenario side by side with the plan it was copied from. */
export function CompareView({ snapshot, version, run, onShowGantt, onAdopt, onDiscard, adoptLabel, discardLabel }: Props) {
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const id = snapshot.project.id;

  useEffect(() => {
    run(async () => setCmp(await api.comparison(id)));
  }, [id, version, run]);

  const tasks = useMemo(
    () => (cmp ? cmp.tasks.filter((t) => !t.summary && (!onlyChanges || t.status !== 'same')) : []),
    [cmp, onlyChanges],
  );
  if (!cmp) return <div className="empty">Comparando con el plan base…</div>;

  const finishDelta = delta(cmp.base.finish, cmp.scenario.finish);
  const counts = cmp.tasks.filter((t) => !t.summary).reduce<Record<string, number>>((m, t) => ({ ...m, [t.status]: (m[t.status] ?? 0) + 1 }), {});

  return (
    <div className="compare-view scroll">
      <div className="toolbar">
        <div className="compare-title">
          <h2>{cmp.scenarioName}</h2>
          <span className="muted">comparado con «{cmp.baseName}»</span>
        </div>
        <div className="toolbar-group">
          <button className="btn" onClick={onShowGantt} title="Abre el escenario en el Gantt con las fechas del plan original dibujadas como contorno, para ver qué se mueve."><Icon name="gantt" /> Ver en el Gantt</button>
          <button className="btn danger" onClick={onDiscard} title="Cierra el escenario sin tocar el plan original.">{discardLabel ?? 'Descartar escenario'}</button>
          <button className="btn primary" onClick={onAdopt} title={
              adoptLabel
                ? 'Aplica estos cambios al plan en un solo paso, que se puede deshacer con Ctrl+Z.'
                : 'El escenario pasa a ser el plan: toma su nombre y su archivo, y el plan anterior se cierra. Nada se escribe en disco hasta que guardes.'
            }>{adoptLabel ?? 'Adoptar como plan'}</button>
        </div>
      </div>

      <div className="stat-grid">
        <Stat label="Fin del proyecto" base={formatDate(cmp.base.finish)} value={formatDate(cmp.scenario.finish)}
          delta={signed(finishDelta)} tone={finishDelta == null || finishDelta === 0 ? 'same' : finishDelta > 0 ? 'worse' : 'better'} />
        <Stat label="Costo" base={money(cmp.base.cost)} value={money(cmp.scenario.cost)}
          delta={money(cmp.scenario.cost - cmp.base.cost)} tone={tone(cmp.scenario.cost - cmp.base.cost)} />
        <Stat label="Trabajo" base={hours(cmp.base.workHours)} value={hours(cmp.scenario.workHours)}
          delta={hours(cmp.scenario.workHours - cmp.base.workHours)} tone={tone(cmp.scenario.workHours - cmp.base.workHours)} />
        <Stat label="Tareas" base={String(cmp.base.tasks)} value={String(cmp.scenario.tasks)}
          delta={`${counts.changed ?? 0} cambian · ${counts.added ?? 0} nuevas · ${counts.removed ?? 0} quitadas`} tone="same" />
      </div>

      <section className="cards">
        <h2>Recursos</h2>
        <table className="data-table">
          <thead>
            <tr><th>Recurso</th><th className="right">Trabajo base</th><th className="right">Trabajo escenario</th><th>Estado</th></tr>
          </thead>
          <tbody>
            {cmp.resources.map((r) => (
              <tr key={r.name} className={r.inScenario ? '' : 'st-removed'}>
                <td>{r.name}</td>
                <td className="right">{hours(r.baseWorkHours)}</td>
                <td className="right">{hours(r.workHours)}</td>
                <td>
                  {!r.inScenario ? <span className="pill removed">sale del plan</span>
                    : !r.inBase ? <span className="pill added">nuevo</span>
                    : r.overallocated ? <span className="pill bad"><Icon name="alert" size={12} /> sobreasignado</span>
                    : r.baseOverallocated ? <span className="pill good">resuelta</span> : <span className="muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="cards">
        <div className="section-head">
          <h2>Tareas</h2>
          <label className="check-row">
            <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />
            Solo las que cambian
          </label>
        </div>
        {tasks.length === 0 ? (
          <p className="muted">{onlyChanges ? 'Ninguna tarea cambia en el escenario.' : 'El plan no tiene tareas.'}</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr><th className="num">#</th><th>Tarea</th><th>Recursos</th><th>Fin base</th><th>Fin escenario</th><th className="right">Δ</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {tasks.map((t) => {
                const d = delta(t.baseFinish, t.finish);
                return (
                  <tr key={`${t.uid}-${t.baseUid}`} className={`st-${t.status}`}>
                    <td className="muted num">{t.id}</td>
                    <td className="ellipsis" title={t.name}>{t.name}</td>
                    <td className="ellipsis" title={`${t.baseResources ?? ''} → ${t.resources ?? ''}`}>
                      {t.baseResources !== t.resources && t.status === 'changed' ? (
                        <><span className="muted strike">{t.baseResources || '—'}</span> → {t.resources || '—'}</>
                      ) : (t.resources ?? t.baseResources ?? '')}
                    </td>
                    <td>{formatDate(t.baseFinish)}</td>
                    <td>{formatDate(t.finish)}</td>
                    <td className={`right ${d && d > 0 ? 'worse' : d && d < 0 ? 'better' : ''}`}>{signed(d)}</td>
                    <td><span className={`pill ${t.status}`}>{STATUS[t.status]}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

const tone = (d: number) => (Math.abs(d) < 0.005 ? 'same' : d > 0 ? 'worse' : 'better');

function Stat(props: { label: string; base: string; value: string; delta: string; tone: 'same' | 'worse' | 'better' }) {
  return (
    <div className="stat">
      <span className="stat-label">{props.label}</span>
      <strong className="stat-value">{props.value}</strong>
      <span className="muted small">base: {props.base}</span>
      <span className={`stat-delta ${props.tone}`}>{props.delta}</span>
    </div>
  );
}
