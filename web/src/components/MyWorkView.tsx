import { useEffect, useMemo, useState } from 'react';
import { api, type Assignment, type ProjectInfo, type Snapshot, type Task } from '../api';
import { sameName, useMe } from '../me';
import { DAY, formatDate, hours, percent } from '../time';
import { Tile } from './TrackingView';

/**
 * Mi trabajo (D-36): the tasks of one person across the open plans, by urgency, with their
 * progress editable in place. The app has no accounts: the user picks their resource name once
 * and the browser remembers it (me.ts). Scenarios are copies and are left out.
 */

interface Props {
  open: ProjectInfo[];
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  /** a plan changed here (its new snapshot) */
  onChanged: (s: Snapshot) => void;
  onOpenTask: (projectId: string, uid: number) => void;
  onPortfolio: () => void;
}

interface Item {
  project: ProjectInfo;
  task: Task;
  assignment: Assignment;
}

const SOON = 14 * DAY;

export function MyWorkView({ open, version, run, onChanged, onOpenTask, onPortfolio }: Props) {
  const ids = open.filter((p) => !p.scenarioOf).map((p) => p.id).join(',');
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null);
  const [me, setMe] = useMe();

  useEffect(() => {
    let live = true;
    run(async () => {
      const list = await Promise.all(ids.split(',').filter(Boolean).map((id) => api.snapshot(id)));
      if (live) setSnaps(list);
    });
    return () => {
      live = false;
    };
  }, [ids, version, run]);

  const people = useMemo(() => {
    const names = new Map<string, string>();
    for (const s of snaps ?? []) for (const r of s.resources) if (r.type === 'work' && r.name.trim()) names.set(r.name.trim().toLocaleLowerCase(), r.name.trim());
    return [...names.values()].sort((a, b) => a.localeCompare(b, 'en'));
  }, [snaps]);
  const who = people.find((n) => sameName(n, me)) ?? '';

  const items = useMemo(() => {
    const out: Item[] = [];
    if (!who) return out;
    for (const s of snaps ?? []) {
      const mine = new Set(s.resources.filter((r) => r.type === 'work' && sameName(r.name, who)).map((r) => r.uid));
      const byUid = new Map(s.tasks.map((t) => [t.uid, t]));
      for (const a of s.assignments) {
        const t = mine.has(a.resourceUid) ? byUid.get(a.taskUid) : undefined;
        if (t && !t.summary) out.push({ project: s.project, task: t, assignment: a });
      }
    }
    return out;
  }, [snaps, who]);

  const today = Date.now();
  const pending = items.filter((i) => i.task.percentComplete < 1);
  const byStart = (a: Item, b: Item) => a.task.start - b.task.start;
  const overdue = pending.filter((i) => i.task.finish < today).sort((a, b) => a.task.finish - b.task.finish);
  const doing = pending.filter((i) => i.task.start <= today && i.task.finish >= today).sort((a, b) => a.task.finish - b.task.finish);
  const soon = pending.filter((i) => i.task.start > today && i.task.start <= today + SOON).sort(byStart);
  const later = pending.filter((i) => i.task.start > today + SOON).sort(byStart);
  const done = items.filter((i) => i.task.percentComplete >= 1).sort((a, b) => b.task.finish - a.task.finish);
  const left = pending.reduce((s, i) => s + i.assignment.workHours * (1 - i.task.percentComplete), 0);
  const multi = new Set(items.map((i) => i.project.id)).size > 1;

  const save = (projectId: string, uid: number, value: number) =>
    run(async () => {
      const s = await api.updateTask(projectId, uid, { percentComplete: value });
      setSnaps((list) => list?.map((x) => (x.project.id === projectId ? s : x)) ?? null);
      onChanged(s);
    });

  if (snaps && snaps.length === 0)
    return (
      <div className="not-available">
        <h2>My work</h2>
        <p className="muted">No plans are open. Open the plans you work on to see your tasks here.</p>
        <button className="btn primary" onClick={onPortfolio}>Ir a Cartera</button>
      </div>
    );

  return (
    <div className="tracking mywork scroll">
      <div className="toolbar tracking-bar">
        <label className="inline-field" title="Your name as it appears in the plans' people. This browser remembers it, and the «My tasks» filter of the Project view uses it too.">
          <span>Soy</span>
          <select value={who} onChange={(e) => setMe(e.target.value)}>
            <option value="">Choose your name…</option>
            {people.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <span className="muted small">
          {who ? `${who}'s tasks in ${ids.split(',').filter(Boolean).length === 1 ? 'the open plan' : 'the open plans'}, as of today (${new Date(today).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })}).` : 'Choose who you are to see your tasks.'}
        </span>
      </div>

      {snaps && !who && (
        <div className="not-available">
          <h2>Who are you?</h2>
          <p className="muted">
            {people.length
              ? 'Choose your name in the list above: they are the people assigned in the open plans.'
              : 'The open plans have no people assigned. Add people in the People section.'}
            {me && people.length ? ` («${me}» is not in the open plans.)` : ''}
          </p>
        </div>
      )}

      {who && (
        <>
          <section className="tiles" aria-label="Summary">
            <Tile label="Overdue" help="Your tasks whose finish has passed and are not at 100 %." value={String(overdue.length)} status={overdue.length ? 'critical' : 'good'} statusText={overdue.length ? 'Review' : 'None'} />
            <Tile label="In progress" help="Your tasks that should be under way today." value={String(doing.length)} />
            <Tile label="Next 2 weeks" help="Your tasks starting in the next 14 days." value={String(soon.length)} />
            <Tile label="Work left" help="Your assigned hours on unfinished tasks, minus the recorded progress." value={hours(left)} sub={`${pending.length} tasks not done`} />
          </section>

          <div className="tracking-lists">
            <MyList title="Overdue" empty="Nothing overdue." items={overdue} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
            <MyList title="In progress" empty="Nothing in progress today." items={doing} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
            <MyList title="Next 2 weeks" empty="Nothing starts in the next 2 weeks." items={soon} today={today} multi={multi} onSave={save} onOpen={onOpenTask} />
          </div>
          {later.length > 0 && <MyList title="Later" items={later} today={today} multi={multi} onSave={save} onOpen={onOpenTask} collapsed />}
          {done.length > 0 && <MyList title="Done" items={done} today={today} multi={multi} onSave={save} onOpen={onOpenTask} collapsed />}
        </>
      )}
    </div>
  );
}

function MyList(props: {
  title: string;
  empty?: string;
  items: Item[];
  today: number;
  multi: boolean;
  collapsed?: boolean;
  onSave: (projectId: string, uid: number, value: number) => void;
  onOpen: (projectId: string, uid: number) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all || props.collapsed ? props.items : props.items.slice(0, 8);
  const list =
    props.items.length === 0 ? (
      <p className="muted small">{props.empty}</p>
    ) : (
      <ul className="task-list">
        {shown.map((i) => (
          <MyRow key={`${i.project.id}:${i.task.uid}`} item={i} today={props.today} multi={props.multi} onSave={props.onSave} onOpen={props.onOpen} />
        ))}
      </ul>
    );
  if (props.collapsed)
    return (
      <details className="tracking-card list-card">
        <summary className="card-head">
          <h3>
            {props.title} <span className="badge muted-badge">{props.items.length}</span>
          </h3>
        </summary>
        {list}
      </details>
    );
  return (
    <section className="tracking-card list-card">
      <header className="card-head">
        <h3>
          {props.title} <span className="badge muted-badge">{props.items.length}</span>
        </h3>
      </header>
      {list}
      {props.items.length > 8 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${props.items.length}`}
        </button>
      )}
    </section>
  );
}

function MyRow({ item, today, multi, onSave, onOpen }: { item: Item; today: number; multi: boolean; onSave: (projectId: string, uid: number, value: number) => void; onOpen: (projectId: string, uid: number) => void }) {
  const { project, task, assignment } = item;
  const [text, setText] = useState(String(Math.round(task.percentComplete * 100)));
  useEffect(() => setText(String(Math.round(task.percentComplete * 100))), [task.percentComplete]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (!Number.isFinite(v) || text.trim() === '') return setText(String(Math.round(task.percentComplete * 100)));
    const value = Math.min(100, Math.max(0, v)) / 100;
    if (Math.abs(value - task.percentComplete) > 0.0001) onSave(project.id, task.uid, value);
  };
  const late = task.percentComplete < 1 && task.finish < today ? Math.round((today - task.finish) / DAY) : 0;
  return (
    <li className="mywork-row">
      <button className="task-link" onClick={() => onOpen(project.id, task.uid)} title="Open this task in the Project view">
        <span className="task-id">{task.id}</span>
        <span className="task-name">{task.name}</span>
        <span className="task-meta">
          {multi ? `${project.name} · ` : ''}
          {formatDate(task.start)} → {formatDate(task.finish)}
          {late ? ` · due ${late} d ago` : ''} · {hours(assignment.workHours)}
          {Math.abs(assignment.units - 1) > 0.001 ? ` at ${percent(assignment.units)}` : ''}
        </span>
      </button>
      <span className="mywork-progress">
        <input
          type="number"
          min={0}
          max={100}
          step={5}
          className="pct-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          aria-label={`Progress of ${task.name}, in percent`}
          title="The task's actual progress (%). Saved when you leave the field or press Enter, and Ctrl+Z in its plan undoes it."
        />
        <span aria-hidden>%</span>
        {task.percentComplete < 1 && (
          <button className="btn" onClick={() => onSave(project.id, task.uid, 1)} title="Marks the task at 100 %">
            Done
          </button>
        )}
      </span>
    </li>
  );
}
