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
const LEVEL_TEXT: Record<Level, string> = { critical: 'High', warning: 'Medium', info: 'Low' };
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
        title: 'Finish after their deadline',
        help: 'Tasks and phases with a deadline whose expected finish is later than it.',
        // phases too: an epic's phase keeps the date promised for its placeholder (D-43)
        tasks: snapshot.tasks.filter((t) => t.percentComplete < 1 && t.deadline != null && t.finish > t.deadline).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Finish ${formatDate(t.finish)} · deadline ${formatDate(t.deadline)} · ${days(t.finish - (t.deadline ?? 0))} d after`,
      },
      {
        id: 'overdue',
        level: 'critical',
        title: 'Overdue, not done',
        help: 'Their finish has passed (before the status date) and they are not at 100 %. They are late or their progress needs updating.',
        tasks: pending.filter((t) => t.finish < status).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Finish ${formatDate(t.finish)} · ${days(status - t.finish)} d ago · ${percent(t.percentComplete)} done`,
      },
      {
        id: 'slipped',
        level: 'warning',
        title: 'Moved against the baseline',
        help: 'They finish at least one day later than approved in the baseline.',
        tasks: pending.filter((t) => t.baselineFinish != null && t.finish - t.baselineFinish >= DAY).sort((a, b) => b.finish - (b.baselineFinish ?? 0) - (a.finish - (a.baselineFinish ?? 0))),
        meta: (t) => `+${days(t.finish - (t.baselineFinish ?? 0))} d · baseline ${formatDate(t.baselineFinish)}${t.critical ? ' · critical' : ''}`,
        notApplicable: hasBaseline ? undefined : 'The plan has no baseline.',
      },
      {
        id: 'overallocated',
        level: 'warning',
        title: 'With overallocated people',
        help: 'One of their people has more work than they can do on those days. Leveling solves it (Project view → Leveling).',
        tasks: pending.filter((t) => flagged.has(t.uid)).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}${t.resourceNames ? ` · ${t.resourceNames}` : ''}`,
        notApplicable: usesResources ? undefined : 'The plan assigns no people.',
      },
      {
        id: 'critical',
        level: 'warning',
        title: 'On the critical path',
        help: "They have no slack: any delay on them delays the plan's finish.",
        tasks: pending.filter((t) => t.critical && !t.milestone).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}${t.resourceNames ? ` · ${t.resourceNames}` : ''}`,
      },
      {
        id: 'unassigned',
        level: 'warning',
        title: 'Nobody assigned',
        help: "Tasks with a duration that nobody is assigned to: their work counts in nobody's load.",
        tasks: pending.filter((t) => !t.milestone && t.duration > 0 && !t.resourceNames).sort((a, b) => a.start - b.start),
        meta: (t) => `${formatDate(t.start)} → ${formatDate(t.finish)}`,
        notApplicable: usesResources ? undefined : 'The plan assigns no people.',
      },
      {
        id: 'nearCritical',
        level: 'info',
        title: 'Nearly critical (under 3 days of slack)',
        help: "A small delay makes them critical and moves the plan's finish.",
        tasks: pending.filter((t) => !t.critical && !t.milestone && t.totalSlack > 0 && t.totalSlack < 3 * workDay).sort((a, b) => a.totalSlack - b.totalSlack),
        meta: (t) => `Slack ${workDays(t.totalSlack).toLocaleString('en-GB')} d · finish ${formatDate(t.finish)}`,
      },
      {
        id: 'noPredecessor',
        level: 'info',
        title: 'No predecessors',
        help: 'Their start depends on no other task (except those starting with the plan). If something earlier slips, these do not move and the plan looks better than it is.',
        tasks: leaves.filter((t) => !linked(t, true) && startOfDay(t.start) > startDay).sort((a, b) => a.start - b.start),
        meta: (t) => `Start ${formatDate(t.start)}`,
      },
      {
        id: 'noSuccessor',
        level: 'info',
        title: 'No successors',
        help: "Nothing depends on them (except those finishing with the plan). If they slip, the plan's finish does not show it.",
        tasks: leaves.filter((t) => !linked(t, false) && startOfDay(t.finish) < finishDay).sort((a, b) => a.finish - b.finish),
        meta: (t) => `Finish ${formatDate(t.finish)}`,
      },
      {
        id: 'constraints',
        level: 'info',
        title: 'Date pinned by a constraint',
        help: '«Must start/finish on» or «Start/finish no later than»: the engine does not move them even if their predecessors slip.',
        tasks: pending.filter((t) => HARD_CONSTRAINTS.has(t.constraintType)).sort((a, b) => a.start - b.start),
        meta: (t) => `${t.constraintText ?? 'Constraint'} · ${formatDate(t.start)} → ${formatDate(t.finish)}`,
      },
      {
        id: 'long',
        level: 'info',
        title: 'Very long (over 20 working days)',
        help: 'They are hard to track: progress shows late. Better split them into shorter tasks.',
        tasks: pending.filter((t) => !t.milestone && t.duration > 20 * workDay).sort((a, b) => b.duration - a.duration),
        meta: (t) => `${workDays(t.duration).toLocaleString('en-GB')} working days`,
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
    return <Tile label={label} help={help} value={String(n)} status={st} statusText={n === 0 ? 'None' : level === 'critical' ? 'Act now' : 'Watch'} sub={n ? `${names.length} ${names.length === 1 ? 'kind' : 'kinds'} of risk` : 'tasks affected'} />;
  };

  return (
    <div className="tracking risk scroll">
      <p className="muted small team-intro">
        The schedule's weak spots, worked out from the plan as of the status date ({formatDate(status)}). It is not a risk register: the engine does not
        model those. Each task opens in the Project view.
        {p.statusDate == null && ' The plan has no status date, so today is used: change it in Tracking if progress is recorded as of another date.'}
      </p>
      <section className="tiles" aria-label="Risk summary">
        {tile('critical', 'High risk', 'Tasks already failing: deadlines, or overdue and not done.')}
        {tile('warning', 'Medium risk', 'Tasks that may delay the plan: slips against the baseline, overallocation, critical path, nobody assigned.')}
        {tile('info', 'Low risk', "The plan's weaknesses: little slack, tasks without links, pinned dates or very long tasks.")}
      </section>

      <div className="risk-list">
        {LEVEL_ORDER.flatMap((level) => found.filter((c) => c.level === level)).map((c) => (
          <RiskCard key={c.id} check={c} onOpen={onOpenTask} />
        ))}
      </div>

      {(passed.length > 0 || skipped.length > 0) && (
        <section className="tracking-card">
          <header className="card-head">
            <h3>No problems</h3>
          </header>
          <ul className="risk-passed">
            {passed.map((c) => (
              <li key={c.id}>
                <Icon name="check" size={14} /> {c.title}: none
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
            <button className="task-link" onClick={() => onOpen(t.uid)} title="Open this task in the Project view">
              <span className="task-id">{t.id}</span>
              <span className="task-name">{t.name}</span>
              <span className="task-meta">{check.meta(t)}</span>
            </button>
          </li>
        ))}
      </ul>
      {check.tasks.length > 6 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${check.tasks.length}`}
        </button>
      )}
    </section>
  );
}
