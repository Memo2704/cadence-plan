import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../icons';
import { api, type Calendar, type CalendarDay, type CalendarList, type DayMode, type Snapshot, type TimeRange } from '../api';
import { DAY, formatDate } from '../time';

interface Props {
  snapshot: Snapshot;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  mutate: (job: () => Promise<Snapshot>) => Promise<boolean>;
}

/** Monday first, as Spanish calendars are read; dayNum follows java.util.Calendar (1 = Sunday). */
const WEEK_ORDER = [2, 3, 4, 5, 6, 7, 1];
const SHORT = ['', 'D', 'L', 'M', 'X', 'J', 'V', 'S'];
const DEFAULT_HOURS: TimeRange[] = [
  { start: '08:00', end: '12:00' },
  { start: '13:00', end: '17:00' },
];
const monthFmt = new Intl.DateTimeFormat('es', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export function CalendarsView({ snapshot, version, run, mutate }: Props) {
  const id = snapshot.project.id;
  const [list, setList] = useState<CalendarList | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    run(async () => {
      const l = await api.calendars(id);
      setList(l);
      setSelected((s) => (s && l.calendars.some((c) => c.key === s) ? s : l.projectCalendarKey ?? l.calendars[0]?.key ?? null));
    });
  }, [id, version, run]);

  if (!list) return <div className="hist-msg">Cargando calendarios…</div>;
  const cal = list.calendars.find((c) => c.key === selected) ?? null;
  const bases = list.calendars.filter((c) => c.kind === 'base');
  const resources = list.calendars.filter((c) => c.kind === 'resource');

  return (
    <div className="calendars-view">
      <div className="toolbar">
        <label className="inline-field" title="Calendario que siguen las tareas sin recursos y los recursos basados en él: qué días y horas son laborables.">
          <span>Calendario del proyecto</span>
          <select value={list.projectCalendarKey ?? ''} onChange={(e) => mutate(() => api.setProjectCalendar(id, e.target.value))}>
            {bases.map((c) => (
              <option key={c.key} value={c.key}>{c.name}</option>
            ))}
          </select>
        </label>
        <button className="btn" onClick={() => setCreating(true)} title="Crea un calendario (p. ej. «Turno noche» o «Media jornada») copiando otro, para asignarlo al proyecto o a recursos.">+ Nuevo calendario base</button>
        <span className="muted hint">
          Los calendarios base se comparten entre los proyectos abiertos, como en la versión de escritorio. Los cambios reprograman las tareas al momento y se pueden deshacer.
        </span>
      </div>
      <div className="cal-layout">
        <nav className="cal-list scroll" aria-label="Calendarios">
          <h3>Base</h3>
          <ul>
            {bases.map((c) => (
              <li key={c.key}>
                <button className={`cal-item${c.key === selected ? ' active' : ''}`} onClick={() => setSelected(c.key)}>
                  <span className="ellipsis" title={c.name}>{c.name}</span>
                  {c.projectCalendar && <span className="badge">Proyecto</span>}
                </button>
              </li>
            ))}
          </ul>
          <h3>Recursos</h3>
          {resources.length === 0 && <p className="muted small">Sin calendarios de recurso</p>}
          <ul>
            {resources.map((c) => (
              <li key={c.key}>
                <button className={`cal-item${c.key === selected ? ' active' : ''}`} onClick={() => setSelected(c.key)}>
                  <span className="ellipsis" title={c.resourceName ?? c.name}>{c.resourceName ?? c.name}</span>
                  {c.exceptions.length > 0 && <span className="badge muted-badge">{c.exceptions.length}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {cal ? (
          <CalendarEditor key={cal.key} cal={cal} bases={bases} resources={resources} projectId={id} version={version} run={run} mutate={mutate} />
        ) : (
          <div className="empty">Selecciona un calendario.</div>
        )}
      </div>
      {creating && (
        <NewCalendarDialog
          bases={bases}
          onCancel={() => setCreating(false)}
          onCreate={async (name, copyFrom) => {
            setCreating(false);
            await mutate(() => api.createCalendar(id, name, copyFrom || undefined));
          }}
        />
      )}
    </div>
  );
}

/** the engine's built-in week (Mon–Fri 8–12, 13–17): not a calendar you can edit or pick */
const BUILT_IN = 'default base';

function CalendarEditor(props: {
  cal: Calendar;
  bases: Calendar[];
  resources: Calendar[];
  projectId: string;
  version: number;
  run: Props['run'];
  mutate: Props['mutate'];
}) {
  const { cal, projectId: id, mutate } = props;
  const [editingDay, setEditingDay] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const week = WEEK_ORDER.map((n) => cal.week.find((d) => d.dayNum === n)!);
  const baseKey = props.bases.find((b) => b.name === cal.baseName)?.key ?? '';

  return (
    <div className="cal-editor scroll">
      <header className="cal-head">
        {renaming != null ? (
          <input
            autoFocus
            className="project-name-input"
            value={renaming}
            aria-label="Nombre del calendario"
            onChange={(e) => setRenaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renaming.trim()) {
                setRenaming(null);
                mutate(() => api.renameCalendar(id, cal.key, renaming.trim()));
              }
              if (e.key === 'Escape') setRenaming(null);
            }}
            onBlur={() => setRenaming(null)}
          />
        ) : (
          <h2>
            {cal.kind === 'resource' ? `Calendario de ${cal.resourceName}` : cal.name}
            {cal.kind === 'base' && (
              <button className="btn icon small-btn" title="Renombrar calendario" aria-label="Renombrar calendario" onClick={() => setRenaming(cal.name)}>
                <Icon name="pencil" size={14} />
              </button>
            )}
          </h2>
        )}
        {cal.kind === 'resource' && (
          <label className="inline-field" title="El calendario de este recurso copia la semana y los festivos de este calendario base; aquí solo se añaden sus propias excepciones (vacaciones, horario distinto).">
            <span>Basado en</span>
            <select value={baseKey} onChange={(e) => e.target.value && mutate(() => api.setResourceBaseCalendar(id, cal.resourceUid!, e.target.value))}>
              {!baseKey && <option value="">{cal.baseName === BUILT_IN ? 'Semana interna del motor (no editable)' : cal.baseName ?? '—'}</option>}
              {props.bases.map((b) => (
                <option key={b.key} value={b.key}>{b.name}</option>
              ))}
            </select>
          </label>
        )}
      </header>

      {cal.kind === 'base' && (
        <Followers cal={cal} bases={props.bases} resources={props.resources} onRebase={(uids) => mutate(() => api.setResourcesBaseCalendar(id, uids, cal.key))} />
      )}
      {cal.kind === 'resource' && cal.baseName === BUILT_IN && (
        <p className="cal-note">
          Este recurso sigue la semana interna del motor (lunes a viernes, 8–12 y 13–17), que no se puede editar: los cambios en el calendario del proyecto no le
          afectan. Elige un calendario en «Basado en» para que los siga.
        </p>
      )}

      <section className="cal-section">
        <h3>Semana laboral</h3>
        <table className="week-table">
          <tbody>
            {week.map((d) => (
              <tr key={d.dayNum} className={d.working ? '' : 'off'}>
                <th scope="row">{d.name}</th>
                <td>
                  <span className={`chip-state ${d.working ? 'on' : 'off'}`}>{d.working ? 'Laborable' : 'No laborable'}</span>
                  {d.inherited && <span className="muted small help-label" title="Este día no se ha cambiado aquí: toma su horario del calendario base."> · heredado</span>}
                </td>
                <td className="hours-cell">{d.working ? d.hours.map((h) => `${h.start}–${h.end}`).join(', ') : '—'}</td>
                <td>
                  <button className="btn" onClick={() => setEditingDay(editingDay === d.dayNum ? null : d.dayNum)} aria-expanded={editingDay === d.dayNum}>
                    Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editingDay != null && (
          <DayEditor
            title="Cambiar días de la semana"
            initialHours={cal.week.find((d) => d.dayNum === editingDay)!.hours}
            initialMode={cal.week.find((d) => d.dayNum === editingDay)!.working ? 'hours' : 'nonworking'}
            weekDays={[editingDay]}
            defaultLabel={cal.kind === 'resource' ? 'Heredar del calendario base' : 'Restablecer al predeterminado'}
            onCancel={() => setEditingDay(null)}
            onApply={async (mode, hours, days) => {
              if (await mutate(() => api.setWeekDays(id, cal.key, days!, mode, hours))) setEditingDay(null);
            }}
          />
        )}
      </section>

      <MonthView {...props} />

      <section className="cal-section">
        <h3 className="help-label" title="Días concretos que no siguen la semana laboral: festivos, vacaciones o jornadas con otro horario. Tienen prioridad sobre la semana.">Excepciones</h3>
        {cal.exceptions.length === 0 && <p className="muted">Sin excepciones. Selecciona días en el mes para crear una (vacaciones, festivos, jornadas especiales).</p>}
        <ul className="exception-list">
          {cal.exceptions.map((x) => (
            <li key={`${x.start}-${x.end}`}>
              <span>
                {formatDate(x.start)}
                {x.end > x.start ? ` → ${formatDate(x.end)}` : ''}
              </span>
              <span className={`chip-state ${x.working ? 'on' : 'off'}`}>{x.working ? x.hours.map((h) => `${h.start}–${h.end}`).join(', ') : 'No laborable'}</span>
              <button className="btn" onClick={() => mutate(() => api.setDays(id, cal.key, x.start, x.end, 'default'))} title="Elimina la excepción: esos días vuelven a seguir la semana laboral.">Quitar</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/**
 * Who follows a base calendar. Imported .pod files often base their resources on the engine's
 * built-in week: tasks with resources follow the resource's calendar, so editing the project
 * calendar then seems to do nothing. Say so, and offer to fix it in one undoable step.
 */
/** Days a calendar's own exceptions make non-working. */
function offDays(cal: Calendar | undefined): Set<number> {
  const out = new Set<number>();
  for (const x of cal?.exceptions ?? []) if (!x.working) for (let d = x.start; d <= x.end; d += DAY) out.add(d);
  return out;
}

/** The calendar's holidays: exception days off on a weekday its week works. */
function holidays(cal: Calendar): number[] {
  return [...offDays(cal)].filter((d) => cal.week.find((w) => w.dayNum === new Date(d).getUTCDay() + 1)?.working).sort((a, b) => a - b);
}

function Followers({ cal, bases, resources, onRebase }: { cal: Calendar; bases: Calendar[]; resources: Calendar[]; onRebase: (uids: number[]) => void }) {
  const following = resources.filter((r) => r.baseName === cal.name);
  const builtIn = resources.filter((r) => r.baseName === BUILT_IN);
  const others = resources.filter((r) => r.baseName !== cal.name && r.baseName !== BUILT_IN);
  // Resources on another base calendar work this calendar's holidays that neither it nor their own calendar has
  const own = cal.projectCalendar ? holidays(cal) : [];
  const lacking = others
    .map((r) => {
      const off = new Set([...offDays(bases.find((b) => b.name === r.baseName)), ...offDays(r)]);
      return { r, days: own.filter((d) => !off.has(d)) };
    })
    .filter((x) => x.days.length > 0);
  const missing = [...new Set(lacking.flatMap((x) => x.days))].sort((a, b) => a - b);
  const theirBases = [...new Set(lacking.map((x) => x.r.baseName ?? '—'))];
  const names = (list: Calendar[]) => {
    const n = list.map((r) => r.resourceName ?? r.name);
    return n.length > 4 ? `${n.slice(0, 4).join(', ')} y ${n.length - 4} más` : n.join(', ');
  };
  if (resources.length === 0) return null;
  return (
    <section className="cal-followers">
      <p className="muted small">
        {following.length === 0
          ? 'Ningún recurso se basa en este calendario.'
          : `${following.length === resources.length ? 'Todos los recursos' : `${following.length} de ${resources.length} recursos`} se basan en este calendario: sus tareas cambian al editarlo.`}
        {cal.projectCalendar && ' Las tareas sin recursos siguen siempre el calendario del proyecto.'}
      </p>
      {cal.projectCalendar && builtIn.length > 0 && (
        <div className="cal-note warn" role="note">
          <p>
            <strong>
              {builtIn.length === 1 ? '1 recurso no sigue' : `${builtIn.length} recursos no siguen`} este calendario
            </strong>{' '}
            ({names(builtIn)}): usan la semana interna del motor, que no se puede editar. Las tareas con recursos se programan con el calendario del recurso,
            así que lo que cambies aquí no las mueve.
          </p>
          <button className="btn primary" onClick={() => onRebase(builtIn.map((r) => r.resourceUid!))}>
            Basar {builtIn.length === 1 ? 'ese recurso' : `esos ${builtIn.length} recursos`} en «{cal.name}»
          </button>
          <span className="muted small"> Se puede deshacer. Sus excepciones (vacaciones) se conservan.</span>
        </div>
      )}
      {lacking.length > 0 && (
        <div className="cal-note warn" role="note">
          <p>
            <strong>
              {lacking.length === 1 ? '1 recurso trabaja' : `${lacking.length} recursos trabajan`}{' '}
              {missing.length === 1 ? 'un feriado' : `${missing.length} feriados`} de este calendario
            </strong>{' '}
            ({names(lacking.map((x) => x.r))}): se basan en {theirBases.map((b) => `«${b}»`).join(', ')}, que no los tiene, y las tareas con recursos siguen el calendario
            del recurso. Faltan: {missing.slice(0, 8).map((d) => formatDate(d)).join(', ')}
            {missing.length > 8 ? ` y ${missing.length - 8} más` : ''}.
          </p>
          <button className="btn primary" onClick={() => onRebase(lacking.map((x) => x.r.resourceUid!))}>
            Basar {lacking.length === 1 ? 'ese recurso' : `esos ${lacking.length} recursos`} en «{cal.name}»
          </button>
          <span className="muted small"> Se puede deshacer. Sus excepciones (vacaciones) se conservan.</span>
        </div>
      )}
      {cal.projectCalendar && others.length > lacking.length && (
        <p className="muted small">
          Otros recursos usan su propio calendario base: {names(others.filter((r) => !lacking.some((x) => x.r === r)))}.
        </p>
      )}
    </section>
  );
}

function MonthView({ cal, projectId: id, version, run, mutate }: Parameters<typeof CalendarEditor>[0]) {
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  });
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const gridStart = useMemo(() => {
    const dow = (new Date(month).getUTCDay() + 6) % 7;
    return month - dow * DAY;
  }, [month]);

  useEffect(() => {
    run(async () => setDays(await api.calendarDays(id, cal.key, gridStart, gridStart + 41 * DAY)));
  }, [id, cal.key, gridStart, version, run]);

  const range = sel ? { start: Math.min(sel.a, sel.b), end: Math.max(sel.a, sel.b) } : null;
  const shift = (n: number) => {
    const d = new Date(month);
    setMonth(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  };
  const click = (date: number, extend: boolean) =>
    setSel((s) => (s && (extend || s.a === s.b) && date !== s.a ? { a: s.a, b: date } : { a: date, b: date }));
  const firstDay = range ? days.find((d) => d.date === range.start) : undefined;

  return (
    <section className="cal-section">
      <div className="month-head">
        <h3>Mes</h3>
        <button className="btn icon" aria-label="Mes anterior" title="Mes anterior" onClick={() => shift(-1)}>‹</button>
        <span className="month-title">{monthFmt.format(month)}</span>
        <button className="btn icon" aria-label="Mes siguiente" title="Mes siguiente" onClick={() => shift(1)}>›</button>
        <button className="btn" onClick={() => setMonth(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))} title="Volver al mes actual.">Hoy</button>
        <span className="muted small">Clic para elegir un día; clic en otro día (o Mayús+clic) para un rango.</span>
      </div>
      <div className="month-grid" role="grid" aria-label={`Días de ${monthFmt.format(month)}`}>
        {WEEK_ORDER.map((n) => (
          <div key={n} className="month-dow" role="columnheader">{SHORT[n]}</div>
        ))}
        {days.map((d) => {
          const inMonth = new Date(d.date).getUTCMonth() === new Date(month).getUTCMonth();
          const selected = range && d.date >= range.start && d.date <= range.end;
          return (
            <button
              key={d.date}
              role="gridcell"
              aria-selected={!!selected}
              className={`month-day${d.working ? ' on' : ' off'}${d.exception ? ' exc' : ''}${inMonth ? '' : ' other'}${selected ? ' sel' : ''}`}
              title={`${formatDate(d.date)} · ${d.working ? d.hours.map((h) => `${h.start}–${h.end}`).join(', ') : 'No laborable'}${d.exception ? ' (excepción)' : ''}`}
              onClick={(e) => click(d.date, e.shiftKey)}
            >
              <span>{new Date(d.date).getUTCDate()}</span>
              {d.working && <small>{Math.round(d.workMs / 3_600_000)} h</small>}
            </button>
          );
        })}
      </div>
      <div className="legend month-legend">
        <i className="lg cal-on" /> laborable <i className="lg cal-off" /> no laborable <i className="lg cal-exc" /> excepción
      </div>
      {range && (
        <DayEditor
          title={`Excepción ${formatDate(range.start)}${range.end > range.start ? ` → ${formatDate(range.end)}` : ''}`}
          initialMode={firstDay?.working ? 'nonworking' : 'hours'}
          initialHours={firstDay?.hours.length ? firstDay.hours : DEFAULT_HOURS}
          defaultLabel="Quitar excepción (volver a la semana laboral)"
          onCancel={() => setSel(null)}
          onApply={async (mode, hours) => {
            if (await mutate(() => api.setDays(id, cal.key, range.start, range.end, mode, hours))) setSel(null);
          }}
        />
      )}
    </section>
  );
}

function DayEditor(props: {
  title: string;
  initialMode: DayMode;
  initialHours: TimeRange[];
  defaultLabel: string;
  /** when set, lets the user extend the change to other week days */
  weekDays?: number[];
  onApply: (mode: DayMode, hours: TimeRange[] | undefined, weekDays?: number[]) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<DayMode>(props.initialMode);
  const [hours, setHours] = useState<TimeRange[]>(props.initialHours.length ? props.initialHours : DEFAULT_HOURS);
  const [days, setDays] = useState<number[]>(props.weekDays ?? []);
  const setRange = (i: number, k: keyof TimeRange, v: string) => setHours(hours.map((h, j) => (j === i ? { ...h, [k]: v } : h)));

  return (
    <form
      className="day-editor"
      onSubmit={(e) => {
        e.preventDefault();
        props.onApply(mode, mode === 'hours' ? hours : undefined, props.weekDays ? days : undefined);
      }}
    >
      <h4>{props.title}</h4>
      {props.weekDays && (
        <fieldset className="day-picks">
          <legend>Aplicar a</legend>
          {WEEK_ORDER.map((n) => (
            <label key={n} className="day-pick">
              <input type="checkbox" checked={days.includes(n)} onChange={(e) => setDays(e.target.checked ? [...days, n] : days.filter((x) => x !== n))} />
              {SHORT[n]}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="mode-picks">
        <legend className="sr-only">Tipo de día</legend>
        <label><input type="radio" name="mode" checked={mode === 'hours'} onChange={() => setMode('hours')} /> Laborable con horario</label>
        <label><input type="radio" name="mode" checked={mode === 'nonworking'} onChange={() => setMode('nonworking')} /> No laborable</label>
        <label><input type="radio" name="mode" checked={mode === 'default'} onChange={() => setMode('default')} /> {props.defaultLabel}</label>
      </fieldset>
      {mode === 'hours' && (
        <div className="ranges">
          {hours.map((h, i) => (
            <div key={i} className="range-row">
              <input type="time" value={h.start} aria-label={`Inicio del tramo ${i + 1}`} onChange={(e) => setRange(i, 'start', e.target.value)} required />
              <span>–</span>
              <input type="time" value={h.end} aria-label={`Fin del tramo ${i + 1}`} onChange={(e) => setRange(i, 'end', e.target.value)} required />
              {hours.length > 1 && (
                <button type="button" className="btn icon" aria-label={`Quitar tramo ${i + 1}`} onClick={() => setHours(hours.filter((_, j) => j !== i))}>×</button>
              )}
            </div>
          ))}
          {hours.length < 5 && (
            <button type="button" className="btn" onClick={() => setHours([...hours, { start: '18:00', end: '20:00' }])}>+ Tramo</button>
          )}
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={props.onCancel}>Cancelar</button>
        <button type="submit" className="btn primary" disabled={!!props.weekDays && days.length === 0}>Aplicar</button>
      </div>
    </form>
  );
}

function NewCalendarDialog(props: { bases: Calendar[]; onCreate: (name: string, copyFrom: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [copyFrom, setCopyFrom] = useState(props.bases.find((b) => b.projectCalendar)?.key ?? '');
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="newcal-title" onMouseDown={props.onCancel}>
      <form
        className="dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) props.onCreate(name.trim(), copyFrom);
        }}
      >
        <h2 id="newcal-title">Nuevo calendario base</h2>
        <label>
          Nombre
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Partir de
          <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">Semana estándar del motor</option>
            {props.bases.map((b) => (
              <option key={b.key} value={b.key}>Copia de {b.name}</option>
            ))}
          </select>
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onCancel}>Cancelar</button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>Crear</button>
        </div>
      </form>
    </div>
  );
}
