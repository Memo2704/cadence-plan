import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Snapshot, Task } from '../api';
import { Icon } from '../icons';
import { DAY, addMonths, formatDate, hours, percent, startOfMonth, startOfWeek } from '../time';

/**
 * A printable report of the plan: key figures, a simplified Gantt (phases and milestones by
 * default), the milestones and the detailed plan. "Guardar como PDF" prints it with the
 * browser's own PDF printer: vector output, no extra libraries, nothing leaves the computer
 * (DECISIONS D-31). The preview is what gets printed.
 */

type Paper = 'A4' | 'A3' | 'letter';
interface Options {
  /** outline levels in the Gantt; 0 = every task */
  depth: number;
  milestones: boolean;
  detail: 'all' | 'same' | 'none';
  critical: boolean;
  baseline: boolean;
  paper: Paper;
}

const DEFAULTS: Options = { depth: 1, milestones: true, detail: 'all', critical: true, baseline: true, paper: 'A4' };
const STORE = 'cadence.reportOptions';
const PAPER: Record<Paper, string> = { A4: 'A4 landscape', A3: 'A3 landscape', letter: 'letter landscape' };
const fmtLong = new Intl.DateTimeFormat('es', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const fmtMonth = new Intl.DateTimeFormat('es', { timeZone: 'UTC', month: 'short' });
const fmtDayMonth = new Intl.DateTimeFormat('es', { timeZone: 'UTC', day: 'numeric', month: 'short' });

function load(): Options {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export function PrintReport({ snapshot, onClose }: { snapshot: Snapshot; onClose: () => void }) {
  const [opt, setOpt] = useState<Options>(load);
  const set = (o: Partial<Options>) => {
    const next = { ...opt, ...o };
    setOpt(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      /* keep for this session */
    }
  };
  const p = snapshot.project;
  const tasks = snapshot.tasks;
  // a plan wrapped in one summary row (common in MS Project files): its phases are the level below
  const roots = tasks.filter((t) => t.level === 0);
  const offset = roots.length === 1 && roots[0].summary ? 1 : 0;
  const maxLevel = Math.max(0, ...tasks.map((t) => t.level)) - offset;
  const inGantt = (t: Task) => opt.depth === 0 || t.level < opt.depth + offset || (opt.milestones && t.milestone);
  const ganttRows = tasks.filter(inGantt);
  const detailRows = opt.detail === 'all' ? tasks : opt.detail === 'same' ? ganttRows : [];
  const milestones = tasks.filter((t) => t.milestone);
  const hasBaseline = tasks.some((t) => t.baselineFinish);

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    document.body.classList.add('printing-report');
    return () => {
      window.removeEventListener('keydown', close);
      document.body.classList.remove('printing-report');
    };
  }, [onClose]);

  const print = () => {
    const title = document.title;
    // the PDF printer suggests the page title as the file name
    document.title = `${p.name} - plan ${new Date().toISOString().slice(0, 10)}`;
    window.print();
    document.title = title;
  };

  return createPortal(
    <div className="report-overlay" role="dialog" aria-label="Informe para PDF">
      <style>{`@page { size: ${PAPER[opt.paper]}; margin: 9mm; }`}</style>
      <aside className="report-options">
        <header>
          <strong>Exportar a PDF</strong>
          <button className="btn icon ghost" onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)">
            <Icon name="close" />
          </button>
        </header>
        <label className="field" title="Cuántos niveles de la estructura entran en el Gantt simplificado. Con muchas tareas, «Solo fases» da una página fácil de leer.">
          <span>Detalle del cronograma</span>
          <select value={opt.depth} onChange={(e) => set({ depth: Number(e.target.value) })}>
            <option value={1}>Solo fases (primer nivel)</option>
            {maxLevel >= 1 && <option value={2}>Hasta el nivel 2</option>}
            {maxLevel >= 2 && <option value={3}>Hasta el nivel 3</option>}
            <option value={0}>Todas las tareas</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={opt.milestones} onChange={(e) => set({ milestones: e.target.checked })} /> Incluir siempre los hitos
        </label>
        <label className="check">
          <input type="checkbox" checked={opt.critical} onChange={(e) => set({ critical: e.target.checked })} /> Resaltar la ruta crítica
        </label>
        {hasBaseline && (
          <label className="check">
            <input type="checkbox" checked={opt.baseline} onChange={(e) => set({ baseline: e.target.checked })} /> Mostrar la línea base
          </label>
        )}
        <label className="field" title="Tabla con las tareas (fechas, duración, avance, recursos) que va después del cronograma.">
          <span>Plan detallado</span>
          <select value={opt.detail} onChange={(e) => set({ detail: e.target.value as Options['detail'] })}>
            <option value="all">Todas las tareas</option>
            <option value="same">Las mismas que el cronograma</option>
            <option value="none">No incluir</option>
          </select>
        </label>
        <label className="field">
          <span>Papel (horizontal)</span>
          <select value={opt.paper} onChange={(e) => set({ paper: e.target.value as Paper })}>
            <option value="A4">A4</option>
            <option value="A3">A3</option>
            <option value="letter">Carta</option>
          </select>
        </label>
        <button className="btn primary" onClick={print}>
          <Icon name="download" size={14} /> Guardar como PDF
        </button>
        <p className="muted small">
          Se abre el diálogo de impresión: elige <strong>«Guardar como PDF»</strong> (o «Microsoft Print to PDF») como impresora. Lo que ves a la derecha es lo
          que se guarda. Nada sale de tu equipo.
        </p>
        <p className="muted small">
          {ganttRows.length} filas en el cronograma{detailRows.length ? ` · ${detailRows.length} en el plan detallado` : ''}
        </p>
      </aside>

      <div className="report-scroll">
        <article className={`report paper-${opt.paper}`}>
          <ReportHeader snapshot={snapshot} />
          <Figures snapshot={snapshot} />
          <section>
            <h2>Cronograma{opt.depth === 0 ? '' : opt.depth === 1 ? ' por fases' : ` hasta el nivel ${opt.depth}`}</h2>
            <GanttTable rows={ganttRows} opt={opt} statusDate={p.statusDate} />
          </section>
          {milestones.length > 0 && <Milestones milestones={milestones} />}
          {detailRows.length > 0 && (
            <section className="page-break">
              <h2>Plan detallado</h2>
              <DetailTable rows={detailRows} />
            </section>
          )}
        </article>
      </div>
    </div>,
    document.body,
  );
}

function ReportHeader({ snapshot }: { snapshot: Snapshot }) {
  const p = snapshot.project;
  return (
    <header className="report-head">
      <div className="report-attribution" aria-label="Atribución del motor original">
        <img src="/attribution/projectlibre-logo.png" width={144} height={31} alt="ProjectLibre" />
        <img src="/attribution/openproj_logo.png" width={104} height={26} alt="OpenProj" />
      </div>
      <div className="report-title">
        <h1>{p.name}</h1>
        <p>
          Del {fmtLong.format(p.start)} al {fmtLong.format(p.finish)}
          {p.manager ? ` · Responsable: ${p.manager}` : ''}
        </p>
      </div>
      <div className="report-meta">
        <span>Generado el {fmtLong.format(Date.now())}</span>
        {p.statusDate ? <span>Fecha de estado: {fmtLong.format(p.statusDate)}</span> : null}
        <span>Cadence Plan · motor ProjectLibre / OpenProj</span>
      </div>
    </header>
  );
}

function Figures({ snapshot }: { snapshot: Snapshot }) {
  const leaves = snapshot.tasks.filter((t) => !t.summary);
  const weight = leaves.reduce((s, t) => s + Math.max(t.duration, 0), 0);
  const done = weight ? leaves.reduce((s, t) => s + t.percentComplete * Math.max(t.duration, 0), 0) / weight : 0;
  const now = snapshot.project.statusDate ?? Date.now();
  const late = leaves.filter((t) => t.percentComplete < 1 && t.finish < now).length;
  const slipped = leaves.filter((t) => t.baselineFinish && t.finish - t.baselineFinish >= DAY).length;
  const next = snapshot.tasks.filter((t) => t.milestone && t.percentComplete < 1).sort((a, b) => a.finish - b.finish)[0];
  const work = leaves.reduce((s, t) => s + t.workHours, 0);
  const figures: [string, string][] = [
    ['Avance', percent(done)],
    ['Tareas', `${leaves.length}`],
    ['Trabajo', hours(work)],
    ['Críticas', `${leaves.filter((t) => t.critical).length}`],
    ['Vencidas sin terminar', `${late}`],
  ];
  if (snapshot.tasks.some((t) => t.baselineFinish)) figures.push(['Retrasadas vs. línea base', `${slipped}`]);
  if (next) figures.push(['Próximo hito', `${next.name} · ${formatDate(next.finish)}`]);
  return (
    <dl className="report-figures">
      {figures.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

interface Tick {
  at: number;
  label: string;
}

/** Weeks, months or quarters, so the header stays readable on one landscape page. */
function ticks(start: number, end: number): Tick[] {
  const days = (end - start) / DAY;
  const out: Tick[] = [];
  if (days <= 75) {
    for (let t = startOfWeek(start); t <= end; t += 7 * DAY) if (t >= start) out.push({ at: t, label: fmtDayMonth.format(t) });
  } else if (days <= 600) {
    // month names, with the year on January and on the first tick; every other label on long plans
    const every = days > 300 ? 2 : 1;
    let i = 0;
    const first = startOfMonth(start) < start ? addMonths(start, 1) : startOfMonth(start);
    for (let t = first; t <= end; t = addMonths(t, 1), i++) {
      const d = new Date(t);
      const year = i === 0 || d.getUTCMonth() === 0 ? ` ${String(d.getUTCFullYear()).slice(2)}` : '';
      out.push({ at: t, label: i % every === 0 || year ? `${fmtMonth.format(t).replace('.', '')}${year}` : '' });
    }
  } else {
    let t = startOfMonth(start);
    while (t < start || new Date(t).getUTCMonth() % 3 !== 0) t = addMonths(t, 1);
    for (; t <= end; t = addMonths(t, 3)) {
      const d = new Date(t);
      out.push({ at: t, label: `T${d.getUTCMonth() / 3 + 1} ${d.getUTCFullYear()}` });
    }
  }
  return out;
}

function GanttTable({ rows, opt, statusDate }: { rows: Task[]; opt: Options; statusDate: number | null }) {
  const range = useMemo(() => {
    if (rows.length === 0) return null;
    let s = Math.min(...rows.map((t) => Math.min(t.start, opt.baseline && t.baselineStart ? t.baselineStart : t.start)));
    let e = Math.max(...rows.map((t) => Math.max(t.finish, opt.baseline && t.baselineFinish ? t.baselineFinish : t.finish)));
    const pad = Math.max(DAY, (e - s) * 0.02);
    s -= pad;
    e += pad;
    return { s, e, ticks: ticks(s, e) };
  }, [rows, opt.baseline]);
  if (!range) return <p className="muted">Sin tareas.</p>;
  const x = (t: number) => `${Math.min(100, Math.max(0, ((t - range.s) / (range.e - range.s)) * 100))}%`;
  const w = (a: number, b: number) => `${Math.max(0.25, ((Math.min(b, range.e) - Math.max(a, range.s)) / (range.e - range.s)) * 100)}%`;
  const today = statusDate ?? Date.now();
  const showToday = today > range.s && today < range.e;
  const minLevel = Math.min(...rows.map((t) => t.level));
  return (
    <table className="report-table gantt">
      <colgroup>
        <col className="c-num" />
        <col className="c-name" />
        <col className="c-date" />
        <col className="c-date" />
        <col className="c-pct" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th>#</th>
          <th>Tarea</th>
          <th>Inicio</th>
          <th>Fin</th>
          <th>%</th>
          <th className="timeline-head">
            {range.ticks.map((t) => (
              <span key={t.at} style={{ left: x(t.at) }}>{t.label}</span>
            ))}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.uid} className={t.summary ? 'summary' : t.milestone ? 'milestone' : ''}>
            <td className="num">{t.id}</td>
            <td style={{ paddingLeft: `${0.4 + (t.level - minLevel) * 0.9}rem` }}>{t.name}</td>
            <td className="nowrap">{formatDate(t.start)}</td>
            <td className="nowrap">{formatDate(t.finish)}</td>
            <td className="num">{t.milestone ? '' : percent(t.percentComplete)}</td>
            <td className="timeline">
              {range.ticks.map((k) => (
                <i key={k.at} className="tick" style={{ left: x(k.at) }} />
              ))}
              {showToday && <i className="today" style={{ left: x(today) }} />}
              {opt.baseline && t.baselineStart && t.baselineFinish && !t.milestone && (
                <i className="base" style={{ left: x(t.baselineStart), width: w(t.baselineStart, t.baselineFinish) }} />
              )}
              {t.milestone ? (
                <i className={`diamond${opt.critical && t.critical ? ' critical' : ''}`} style={{ left: x(t.finish) }} />
              ) : (
                <i
                  className={`bar${t.summary ? ' summary' : ''}${opt.critical && t.critical && !t.summary ? ' critical' : ''}`}
                  style={{ left: x(t.start), width: w(t.start, t.finish) }}
                >
                  {!t.summary && t.percentComplete > 0 && <b style={{ width: `${Math.min(100, t.percentComplete * 100)}%` }} />}
                </i>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Milestones({ milestones }: { milestones: Task[] }) {
  return (
    <section>
      <h2>Hitos</h2>
      <table className="report-table compact">
        <thead>
          <tr>
            <th>#</th>
            <th>Hito</th>
            <th>Fecha</th>
            <th>Línea base</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          {[...milestones]
            .sort((a, b) => a.finish - b.finish)
            .map((t) => {
              const slip = t.baselineFinish ? Math.round((t.finish - t.baselineFinish) / DAY) : null;
              return (
                <tr key={t.uid}>
                  <td className="num">{t.id}</td>
                  <td>{t.name}</td>
                  <td className="nowrap">{formatDate(t.finish)}</td>
                  <td>{t.baselineFinish ? `${formatDate(t.baselineFinish)}${slip ? ` (${slip > 0 ? '+' : ''}${slip} d)` : ''}` : '—'}</td>
                  <td>{t.percentComplete >= 1 ? 'Cumplido' : slip && slip > 0 ? 'Retrasado' : 'Pendiente'}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </section>
  );
}

function DetailTable({ rows }: { rows: Task[] }) {
  const minLevel = Math.min(...rows.map((t) => t.level));
  return (
    <table className="report-table detail">
      <thead>
        <tr>
          <th>#</th>
          <th>EDT</th>
          <th>Tarea</th>
          <th>Duración</th>
          <th>Inicio</th>
          <th>Fin</th>
          <th>%</th>
          <th>Trabajo</th>
          <th>Predecesoras</th>
          <th>Recursos</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.uid} className={t.summary ? 'summary' : ''}>
            <td className="num">{t.id}</td>
            <td>{t.wbs}</td>
            <td style={{ paddingLeft: `${0.4 + (t.level - minLevel) * 0.9}rem` }}>{t.name}</td>
            <td>{t.durationText}</td>
            <td className="nowrap">{formatDate(t.start)}</td>
            <td className="nowrap">{formatDate(t.finish)}</td>
            <td className="num">{percent(t.percentComplete)}</td>
            <td className="num">{t.workHours ? hours(t.workHours) : ''}</td>
            <td>{t.predecessorsText}</td>
            <td>{t.resourceNames}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
