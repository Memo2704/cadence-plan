import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../icons';
import { api, type Calendar, type CalendarDay, type CalendarList, type DayMode, type Snapshot, type TimeRange } from '../api';
import { DAY, formatDate } from '../time';
import { HolidayImportDialog } from './HolidayImport';

interface Props {
  snapshot: Snapshot;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  mutate: (job: () => Promise<Snapshot>) => Promise<boolean>;
}

/** Monday first, as European calendars are read; dayNum follows java.util.Calendar (1 = Sunday). */
const WEEK_ORDER = [2, 3, 4, 5, 6, 7, 1];
const SHORT = ['', 'S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DEFAULT_HOURS: TimeRange[] = [
  { start: '08:00', end: '12:00' },
  { start: '13:00', end: '17:00' },
];
const monthFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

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

  if (!list) return <div className="hist-msg">Loading calendars…</div>;
  const cal = list.calendars.find((c) => c.key === selected) ?? null;
  const bases = list.calendars.filter((c) => c.kind === 'base');
  const resources = list.calendars.filter((c) => c.kind === 'resource');

  return (
    <div className="calendars-view">
      <div className="toolbar">
        <label className="inline-field" title="The calendar followed by tasks without people and by the people based on it: which days and hours are working time.">
          <span>Project calendar</span>
          <select value={list.projectCalendarKey ?? ''} onChange={(e) => mutate(() => api.setProjectCalendar(id, e.target.value))}>
            {bases.map((c) => (
              <option key={c.key} value={c.key}>{c.name}</option>
            ))}
          </select>
        </label>
        <button className="btn" onClick={() => setCreating(true)} title="Creates a calendar (e.g. «Night shift» or «Half time») by copying another one, to give to the project or to people.">+ New base calendar</button>
        <span className="muted hint">
          Base calendars are shared by the open plans, as in the desktop version. Changes reschedule the tasks at once and can be undone.
        </span>
      </div>
      <div className="cal-layout">
        <nav className="cal-list scroll" aria-label="Calendars">
          <h3>Base</h3>
          <ul>
            {bases.map((c) => (
              <li key={c.key}>
                <button className={`cal-item${c.key === selected ? ' active' : ''}`} onClick={() => setSelected(c.key)}>
                  <span className="ellipsis" title={c.name}>{c.name}</span>
                  {c.projectCalendar && <span className="badge">Project</span>}
                </button>
              </li>
            ))}
          </ul>
          <h3>People</h3>
          {resources.length === 0 && <p className="muted small">No people's calendars</p>}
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
          <CalendarEditor key={cal.key} cal={cal} bases={bases} resources={resources} projectId={id} version={version} run={run} mutate={mutate} plan={snapshot.project} />
        ) : (
          <div className="empty">Select a calendar.</div>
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
  plan: { start: number; finish: number };
}) {
  const { cal, projectId: id, mutate } = props;
  const [editingDay, setEditingDay] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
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
            aria-label="Calendar name"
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
            {cal.kind === 'resource' ? `${cal.resourceName}'s calendar` : cal.name}
            {cal.kind === 'base' && (
              <button className="btn icon small-btn" title="Rename calendar" aria-label="Rename calendar" onClick={() => setRenaming(cal.name)}>
                <Icon name="pencil" size={14} />
              </button>
            )}
          </h2>
        )}
        {cal.kind === 'resource' && (
          <label className="inline-field" title="This person's calendar copies the week and holidays of this base calendar; only their own exceptions (time off, other hours) are added here.">
            <span>Based on</span>
            <select value={baseKey} onChange={(e) => e.target.value && mutate(() => api.setResourceBaseCalendar(id, cal.resourceUid!, e.target.value))}>
              {!baseKey && <option value="">{cal.baseName === BUILT_IN ? "The engine's built-in week (not editable)" : cal.baseName ?? '—'}</option>}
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
          This person follows the engine's built-in week (Monday to Friday, 8–12 and 13–17), which cannot be edited: changes to the project calendar do not
          reach them. Choose a calendar in «Based on» so they follow it.
        </p>
      )}

      <section className="cal-section">
        <h3>Working week</h3>
        <table className="week-table">
          <tbody>
            {week.map((d) => (
              <tr key={d.dayNum} className={d.working ? '' : 'off'}>
                <th scope="row">{d.name}</th>
                <td>
                  <span className={`chip-state ${d.working ? 'on' : 'off'}`}>{d.working ? 'Working' : 'Non-working'}</span>
                  {d.inherited && <span className="muted small help-label" title="This day was not changed here: it takes its hours from the base calendar."> · inherited</span>}
                </td>
                <td className="hours-cell">{d.working ? d.hours.map((h) => `${h.start}–${h.end}`).join(', ') : '—'}</td>
                <td>
                  <button className="btn" onClick={() => setEditingDay(editingDay === d.dayNum ? null : d.dayNum)} aria-expanded={editingDay === d.dayNum}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editingDay != null && (
          <DayEditor
            title="Change weekdays"
            initialHours={cal.week.find((d) => d.dayNum === editingDay)!.hours}
            initialMode={cal.week.find((d) => d.dayNum === editingDay)!.working ? 'hours' : 'nonworking'}
            weekDays={[editingDay]}
            defaultLabel={cal.kind === 'resource' ? 'Inherit from the base calendar' : 'Reset to the default'}
            onCancel={() => setEditingDay(null)}
            onApply={async (mode, hours, days) => {
              if (await mutate(() => api.setWeekDays(id, cal.key, days!, mode, hours))) setEditingDay(null);
            }}
          />
        )}
      </section>

      <MonthView {...props} />

      <section className="cal-section">
        <div className="section-head">
          <h3 className="help-label" title="Specific days that do not follow the working week: holidays, time off or days with other hours. They take priority over the week.">Exceptions</h3>
          <button className="btn" onClick={() => setImporting(true)} title="Adds the holidays of an iCalendar file (.ics), such as your country's public holidays, as non-working days of this calendar.">
            <Icon name="upload" /> Import holidays (.ics)…
          </button>
        </div>
        {importing && (
          <HolidayImportDialog
            cal={cal}
            planStart={props.plan.start}
            planFinish={props.plan.finish}
            onCancel={() => setImporting(false)}
            onImport={async (days) => {
              const ok = await mutate(() => api.addHolidays(id, cal.key, days));
              if (ok) setImporting(false);
              return ok;
            }}
          />
        )}
        {cal.exceptions.length === 0 && <p className="muted">No exceptions. Select days in the month to create one (time off, holidays, special days).</p>}
        <ul className="exception-list">
          {cal.exceptions.map((x) => (
            <li key={`${x.start}-${x.end}`}>
              <span>
                {formatDate(x.start)}
                {x.end > x.start ? ` → ${formatDate(x.end)}` : ''}
              </span>
              <span className={`chip-state ${x.working ? 'on' : 'off'}`}>{x.working ? x.hours.map((h) => `${h.start}–${h.end}`).join(', ') : 'Non-working'}</span>
              <button className="btn" onClick={() => mutate(() => api.setDays(id, cal.key, x.start, x.end, 'default'))} title="Removes the exception: those days follow the working week again.">Remove</button>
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
    return n.length > 4 ? `${n.slice(0, 4).join(', ')} and ${n.length - 4} more` : n.join(', ');
  };
  if (resources.length === 0) return null;
  return (
    <section className="cal-followers">
      <p className="muted small">
        {following.length === 0
          ? 'Nobody is based on this calendar.'
          : `${following.length === resources.length ? 'Everyone is' : `${following.length} of ${resources.length} people are`} based on this calendar: their tasks change when it is edited.`}
        {cal.projectCalendar && ' Tasks without people always follow the project calendar.'}
      </p>
      {cal.projectCalendar && builtIn.length > 0 && (
        <div className="cal-note warn" role="note">
          <p>
            <strong>
              {builtIn.length === 1 ? '1 person does not follow' : `${builtIn.length} people do not follow`} this calendar
            </strong>{' '}
            ({names(builtIn)}): they use the engine's built-in week, which cannot be edited. Tasks with people are scheduled with the person's calendar,
            so what you change here does not move them.
          </p>
          <button className="btn primary" onClick={() => onRebase(builtIn.map((r) => r.resourceUid!))}>
            Base {builtIn.length === 1 ? 'that person' : `those ${builtIn.length} people`} on «{cal.name}»
          </button>
          <span className="muted small"> It can be undone. Their exceptions (time off) are kept.</span>
        </div>
      )}
      {lacking.length > 0 && (
        <div className="cal-note warn" role="note">
          <p>
            <strong>
              {lacking.length === 1 ? '1 person works' : `${lacking.length} people work`}{' '}
              {missing.length === 1 ? 'a holiday' : `${missing.length} holidays`} of this calendar
            </strong>{' '}
            ({names(lacking.map((x) => x.r))}): they are based on {theirBases.map((b) => `«${b}»`).join(', ')}, which does not have them, and tasks with people follow the person's
            calendar. Missing: {missing.slice(0, 8).map((d) => formatDate(d)).join(', ')}
            {missing.length > 8 ? ` and ${missing.length - 8} more` : ''}.
          </p>
          <button className="btn primary" onClick={() => onRebase(lacking.map((x) => x.r.resourceUid!))}>
            Base {lacking.length === 1 ? 'that person' : `those ${lacking.length} people`} on «{cal.name}»
          </button>
          <span className="muted small"> It can be undone. Their exceptions (time off) are kept.</span>
        </div>
      )}
      {cal.projectCalendar && others.length > lacking.length && (
        <p className="muted small">
          Other people use their own base calendar: {names(others.filter((r) => !lacking.some((x) => x.r === r)))}.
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
        <h3>Month</h3>
        <button className="btn icon" aria-label="Previous month" title="Previous month" onClick={() => shift(-1)}>‹</button>
        <span className="month-title">{monthFmt.format(month)}</span>
        <button className="btn icon" aria-label="Next month" title="Next month" onClick={() => shift(1)}>›</button>
        <button className="btn" onClick={() => setMonth(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))} title="Back to the current month.">Today</button>
        <span className="muted small">Click to pick a day; click another day (or Shift+click) for a range.</span>
      </div>
      <div className="month-grid" role="grid" aria-label={`Days of ${monthFmt.format(month)}`}>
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
              title={`${formatDate(d.date)} · ${d.working ? d.hours.map((h) => `${h.start}–${h.end}`).join(', ') : 'Non-working'}${d.exception ? ' (exception)' : ''}`}
              onClick={(e) => click(d.date, e.shiftKey)}
            >
              <span>{new Date(d.date).getUTCDate()}</span>
              {d.working && <small>{Math.round(d.workMs / 3_600_000)} h</small>}
            </button>
          );
        })}
      </div>
      <div className="legend month-legend">
        <i className="lg cal-on" /> working <i className="lg cal-off" /> non-working <i className="lg cal-exc" /> exception
      </div>
      {range && (
        <DayEditor
          title={`Exception ${formatDate(range.start)}${range.end > range.start ? ` → ${formatDate(range.end)}` : ''}`}
          initialMode={firstDay?.working ? 'nonworking' : 'hours'}
          initialHours={firstDay?.hours.length ? firstDay.hours : DEFAULT_HOURS}
          defaultLabel="Remove the exception (back to the working week)"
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
          <legend>Apply to</legend>
          {WEEK_ORDER.map((n) => (
            <label key={n} className="day-pick">
              <input type="checkbox" checked={days.includes(n)} onChange={(e) => setDays(e.target.checked ? [...days, n] : days.filter((x) => x !== n))} />
              {SHORT[n]}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="mode-picks">
        <legend className="sr-only">Kind of day</legend>
        <label><input type="radio" name="mode" checked={mode === 'hours'} onChange={() => setMode('hours')} /> Working, with hours</label>
        <label><input type="radio" name="mode" checked={mode === 'nonworking'} onChange={() => setMode('nonworking')} /> Non-working</label>
        <label><input type="radio" name="mode" checked={mode === 'default'} onChange={() => setMode('default')} /> {props.defaultLabel}</label>
      </fieldset>
      {mode === 'hours' && (
        <div className="ranges">
          {hours.map((h, i) => (
            <div key={i} className="range-row">
              <input type="time" value={h.start} aria-label={`Start of period ${i + 1}`} onChange={(e) => setRange(i, 'start', e.target.value)} required />
              <span>–</span>
              <input type="time" value={h.end} aria-label={`End of period ${i + 1}`} onChange={(e) => setRange(i, 'end', e.target.value)} required />
              {hours.length > 1 && (
                <button type="button" className="btn icon" aria-label={`Remove period ${i + 1}`} onClick={() => setHours(hours.filter((_, j) => j !== i))}>×</button>
              )}
            </div>
          ))}
          {hours.length < 5 && (
            <button type="button" className="btn" onClick={() => setHours([...hours, { start: '18:00', end: '20:00' }])}>+ Period</button>
          )}
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={props.onCancel}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!!props.weekDays && days.length === 0}>Apply</button>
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
        <h2 id="newcal-title">New base calendar</h2>
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Start from
          <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">The engine's standard week</option>
            {props.bases.map((b) => (
              <option key={b.key} value={b.key}>Copy of {b.name}</option>
            ))}
          </select>
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>Create</button>
        </div>
      </form>
    </div>
  );
}
