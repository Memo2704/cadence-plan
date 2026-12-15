import { useMemo, useState } from 'react';
import type { Calendar } from '../api';
import { DAY, formatDate } from '../time';

/** One day off read from a calendar file. */
export interface Holiday {
  day: number; // midnight UTC, as the engine keys its days
  name: string;
}

const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });

/** «20270101» or «20270101T090000Z» → that day's midnight UTC */
function dayOf(value: string) {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

/**
 * Reads the all-day events of an iCalendar (.ics) file, the format countries' and companies'
 * holiday calendars are published in (D-52). Multi-day events give one entry per day; yearly
 * events repeat over [fromYear, toYear]. Cancelled events are skipped.
 */
export function parseIcs(text: string, fromYear: number, toYear: number): Holiday[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = new Map<number, Holiday>();
  let ev: Record<string, string> | null = null;
  const add = (day: number, name: string) => {
    if (!out.has(day)) out.set(day, { day, name });
  };
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT' && ev) {
      const start = ev.DTSTART ? dayOf(ev.DTSTART) : null;
      if (start != null && ev.STATUS?.toUpperCase() !== 'CANCELLED') {
        const end = ev.DTEND ? dayOf(ev.DTEND) : null;
        // DTEND is exclusive for all-day events; a timed event ends on its own day
        const days = end != null && end > start ? Math.min(31, Math.round((end - start) / DAY)) : 1;
        const name = unescape(ev.SUMMARY ?? 'Holiday');
        const rule = ev.RRULE ? Object.fromEntries(ev.RRULE.split(';').map((kv) => kv.split('=') as [string, string])) : null;
        const years: number[] = [];
        const y0 = new Date(start).getUTCFullYear();
        if (rule?.FREQ === 'YEARLY') {
          const until = rule.UNTIL ? dayOf(rule.UNTIL) : null;
          const count = rule.COUNT ? +rule.COUNT : Infinity;
          for (let y = y0, n = 0; y <= toYear && n < count; y++, n++) {
            if (until != null && Date.UTC(y, 0, 1) > until) break;
            if (y >= fromYear) years.push(y);
          }
        } else years.push(y0);
        for (const y of years) {
          const d0 = new Date(start);
          const first = Date.UTC(y, d0.getUTCMonth(), d0.getUTCDate());
          for (let i = 0; i < days; i++) add(first + i * DAY, name);
        }
      }
      ev = null;
    } else if (ev) {
      const colon = line.indexOf(':');
      if (colon > 0) ev[line.slice(0, colon).split(';')[0].toUpperCase()] = line.slice(colon + 1);
    }
  }
  return [...out.values()].sort((a, b) => a.day - b.day);
}

interface Props {
  cal: Calendar;
  /** the plan's dates: holidays before its start do not matter */
  planStart: number;
  planFinish: number;
  onImport: (days: number[]) => Promise<boolean>;
  onCancel: () => void;
}

/**
 * Import holidays (D-52): pick an .ics file, see its days and which of them would change
 * anything, choose and add them to the calendar in one undoable step.
 */
export function HolidayImportDialog({ cal, planStart, planFinish, onImport, onCancel }: Props) {
  const [file, setFile] = useState<string | null>(null);
  const [all, setAll] = useState<Holiday[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyPlan, setOnlyPlan] = useState(true);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const startDay = Math.floor(planStart / DAY) * DAY;

  const offWeek = useMemo(() => new Set(cal.week.filter((d) => !d.working).map((d) => d.dayNum)), [cal.week]);
  const already = (day: number) => cal.exceptions.some((x) => !x.working && day >= x.start && day <= x.end);
  const weekend = (day: number) => offWeek.has(new Date(day).getUTCDay() + 1);
  const shown = useMemo(() => (all ?? []).filter((h) => !onlyPlan || h.day >= startDay), [all, onlyPlan, startDay]);
  const counts = shown.filter((h) => !already(h.day) && !weekend(h.day));

  const read = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const text = await f.text();
      if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('This is not an iCalendar file: it should start with BEGIN:VCALENDAR.');
      const from = new Date(planStart).getUTCFullYear();
      const holidays = parseIcs(text, from, Math.max(from, new Date(planFinish).getUTCFullYear()) + 1);
      if (holidays.length === 0) throw new Error('The file has no events with a date.');
      setFile(f.name);
      setAll(holidays);
      // what changes the plan: working days from the plan's start on that are not holidays yet
      setPicked(new Set(holidays.filter((h) => h.day >= startDay && !already(h.day) && !weekend(h.day)).map((h) => h.day)));
    } catch (e) {
      setAll(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggle = (day: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(day)) n.delete(day);
      else n.add(day);
      return n;
    });
  const chosen = shown.filter((h) => picked.has(h.day)).map((h) => h.day);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="ics-title" onMouseDown={onCancel}>
      <form
        className="dialog wide"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!chosen.length) return;
          setBusy(true);
          if (!(await onImport(chosen))) setBusy(false);
        }}
      >
        <h2 id="ics-title">Import holidays into «{cal.name}»</h2>
        <p className="muted small">
          Pick an iCalendar file (.ics), such as your country's or company's public holiday calendar. Its days become non-working days of this calendar, in one step
          that Ctrl+Z undoes.
        </p>
        <label>
          Calendar file
          <input type="file" accept=".ics,text/calendar" onChange={(e) => read(e.target.files?.[0])} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}

        {all && (
          <>
            <div className="section-head">
              <span className="muted small">
                {file}: {all.length} {all.length === 1 ? 'day' : 'days'}, {formatDate(all[0].day)} → {formatDate(all[all.length - 1].day)}
              </span>
              <label className="check-row small">
                <input type="checkbox" checked={onlyPlan} onChange={(e) => setOnlyPlan(e.target.checked)} />
                Only from the plan's start ({formatDate(startDay)})
              </label>
            </div>
            {shown.length === 0 ? (
              <p className="muted">No holidays from the plan's start on.</p>
            ) : (
              <ul className="holiday-list" aria-label="Holidays in the file">
                {shown.map((h) => {
                  const done = already(h.day);
                  const off = weekend(h.day);
                  return (
                    <li key={h.day} className={done ? 'muted' : ''}>
                      <label className="check-row">
                        <input type="checkbox" disabled={done} checked={!done && picked.has(h.day)} onChange={() => toggle(h.day)} />
                        <span className="holiday-date">{weekday.format(h.day)} {formatDate(h.day)}</span>
                        <span className="ellipsis" title={h.name}>{h.name}</span>
                        {done ? <span className="pill">already a holiday</span> : off ? <span className="pill">non-working day</span> : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="row-actions">
              <button type="button" className="btn" onClick={() => setPicked(new Set(shown.filter((h) => !already(h.day)).map((h) => h.day)))}>All</button>
              <button type="button" className="btn" onClick={() => setPicked(new Set(counts.map((h) => h.day)))} title="Only the days that are working days today: the others change nothing.">Working days only</button>
              <button type="button" className="btn" onClick={() => setPicked(new Set())}>None</button>
            </div>
            <p className="muted small">
              Tasks with people follow each person's calendar. People based on another calendar do not get these days: the Followers note above offers to base them on
              this one.
            </p>
          </>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || chosen.length === 0}>
            {chosen.length === 0 ? 'Add holidays' : `Add ${chosen.length} ${chosen.length === 1 ? 'holiday' : 'holidays'}`}
          </button>
        </div>
      </form>
    </div>
  );
}
