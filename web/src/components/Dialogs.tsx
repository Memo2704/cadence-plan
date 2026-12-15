import { useEffect, useMemo, useState } from 'react';
import type { AssignMode, Link, ProjectChanges, ProjectInfo, Resource, ResourceChange, Snapshot, Task } from '../api';
import { percent, toInputDate, withDay } from '../time';

/** Shared modal frame: Escape and clicking outside cancel. */
export function Modal(props: { title: string; onCancel: () => void; children: React.ReactNode; wide?: boolean; onSubmit: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={props.title} onMouseDown={props.onCancel}>
      <form
        className={`dialog${props.wide ? ' wide' : ''}`}
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit();
        }}
      >
        <h2>{props.title}</h2>
        {props.children}
      </form>
    </div>
  );
}

export function Actions(props: { onCancel: () => void; submit: string; disabled?: boolean; danger?: boolean; extra?: React.ReactNode }) {
  return (
    <div className="dialog-actions">
      {props.extra}
      <span className="spacer" />
      <button type="button" className="btn" onClick={props.onCancel}>Cancel</button>
      <button type="submit" className={`btn ${props.danger ? 'danger' : 'primary'}`} disabled={props.disabled}>{props.submit}</button>
    </div>
  );
}

/** Project information: the fields of the desktop "Project Information" dialog the web supports. */
export function ProjectInfoDialog(props: { project: ProjectInfo; onSave: (changes: ProjectChanges) => void; onCancel: () => void }) {
  const p = props.project;
  const [name, setName] = useState(p.name);
  const [start, setStart] = useState(toInputDate(p.start));
  const [manager, setManager] = useState(p.manager?.trim() ?? '');
  const [statusDate, setStatusDate] = useState(toInputDate(p.statusDate));
  const [notes, setNotes] = useState(p.notes ?? '');
  const submit = () => {
    const changes: ProjectChanges = {};
    if (name.trim() && name.trim() !== p.name) changes.name = name.trim();
    if (start && start !== toInputDate(p.start)) changes.start = withDay(p.start, start); // keeps the working start hour
    if (manager !== (p.manager?.trim() ?? '')) changes.manager = manager;
    if (statusDate && statusDate !== toInputDate(p.statusDate)) changes.statusDate = withDay(p.statusDate ?? p.start, statusDate);
    if (notes !== (p.notes ?? '')) changes.notes = notes;
    props.onSave(changes);
  };
  return (
    <Modal title="Project information" onCancel={props.onCancel} onSubmit={submit}>
      <label>
        Name
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <div className="field-row">
        <label>
          Start
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label title="The day tracking refers to: expected progress and overdue tasks are measured up to this date. Empty = today.">
          <span className="help-label">Status date</span>
          <input type="date" value={statusDate} onChange={(e) => setStatusDate(e.target.value)} />
        </label>
      </div>
      <p className="muted small">Changing the start reschedules every task without constraints of its own.</p>
      <label>
        Manager
        <input value={manager} onChange={(e) => setManager(e.target.value)} />
      </label>
      <label>
        Notes
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <Actions onCancel={props.onCancel} submit="Apply" />
    </Modal>
  );
}

interface Pick {
  checked: boolean;
  units: string; // percent for work resources
}

/** Resource picker: builds the engine's resource text ("Ana[50%];Luis") from checkboxes and units. */
export function AssignDialog(props: {
  task: Task;
  snapshot: Snapshot;
  onSave: (resourceNames: string) => void;
  onAddResource: (name: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { task, snapshot } = props;
  const current = useMemo(() => {
    const m = new Map<number, number>();
    for (const a of snapshot.assignments) if (a.taskUid === task.uid) m.set(a.resourceUid, a.units);
    return m;
  }, [snapshot.assignments, task.uid]);
  const [picks, setPicks] = useState<Record<number, Pick>>(() => {
    const o: Record<number, Pick> = {};
    for (const r of snapshot.resources)
      o[r.uid] = { checked: current.has(r.uid), units: String(Math.round((current.get(r.uid) ?? Math.min(1, r.maxUnits || 1)) * 100)) };
    return o;
  });
  // resources added from the dialog show up with the next snapshot
  useEffect(() => {
    setPicks((p) => {
      const o = { ...p };
      for (const r of snapshot.resources) if (!o[r.uid]) o[r.uid] = { checked: true, units: '100' };
      return o;
    });
  }, [snapshot.resources]);
  const [filter, setFilter] = useState('');
  const [newName, setNewName] = useState('');

  const text = snapshot.resources
    .filter((r) => picks[r.uid]?.checked)
    .map((r) => {
      const u = Number(picks[r.uid].units);
      return r.type === 'material' || !Number.isFinite(u) || u === 100 ? r.name : `${r.name}[${u}%]`;
    })
    .join(';');
  const risky = snapshot.resources.filter((r) => picks[r.uid]?.checked && /[;[\]]/.test(r.name));
  const shown = snapshot.resources.filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const set = (r: Resource, change: Partial<Pick>) => setPicks({ ...picks, [r.uid]: { ...picks[r.uid], ...change } });

  return (
    <Modal title={`People on «${task.name}»`} onCancel={props.onCancel} onSubmit={() => props.onSave(text)} wide>
      {snapshot.resources.length > 6 && (
        <input type="search" className="search" placeholder="Filter people…" aria-label="Filter people" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      <div className="assign-list" role="group" aria-label="People">
        {snapshot.resources.length === 0 && <p className="muted">The plan has no people yet. Add one below.</p>}
        {shown.map((r) => (
          <div key={r.uid} className={`assign-row${picks[r.uid]?.checked ? ' on' : ''}`}>
            <label className="assign-name">
              <input type="checkbox" checked={!!picks[r.uid]?.checked} onChange={(e) => set(r, { checked: e.target.checked })} />
              <span className="ellipsis" title={r.name}>{r.name}</span>
              <span className="muted small">{r.type === 'material' ? 'material' : `max. ${percent(r.maxUnits)}`}</span>
            </label>
            {r.type === 'work' && (
              <label className="assign-units">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={picks[r.uid]?.units ?? '100'}
                  disabled={!picks[r.uid]?.checked}
                  aria-label={`${r.name}'s units (%)`}
                  title="Time on this task: 100 % = full time, 50 % = half time."

                  onChange={(e) => set(r, { units: e.target.value })}
                />
                %
              </label>
            )}
          </div>
        ))}
      </div>
      <div className="field-row">
        <input placeholder="New person…" aria-label="New person's name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button
          type="button"
          className="btn"
          disabled={!newName.trim()}
          onClick={async () => {
            await props.onAddResource(newName.trim());
            setNewName('');
          }}
        >
          + Add to the plan
        </button>
      </div>
      <p className="muted small">
        The engine gets: <code>{text || '(no people)'}</code>. On effort-driven tasks the total work stays the same: adding people shortens the duration and removing them lengthens it again.
      </p>
      {risky.length > 0 && <p className="warn-text">Names with «;» or brackets ({risky.map((r) => r.name).join(', ')}) can confuse the engine.</p>}
      <Actions onCancel={props.onCancel} submit="Assign" />
    </Modal>
  );
}

/** Edits or removes one dependency; saving rewrites the successor's predecessors in the engine's syntax. */
export function LinkDialog(props: {
  predecessor: Task;
  successor: Task;
  link: Link;
  onSave: (type: Link['type'], lag: string) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<Link['type']>(props.link.type);
  const [lag, setLag] = useState(props.link.lagText ?? '');
  return (
    <Modal title="Link" onCancel={props.onCancel} onSubmit={() => props.onSave(type, lag.trim())}>
      <p>
        <strong>{props.predecessor.id}. {props.predecessor.name}</strong> → <strong>{props.successor.id}. {props.successor.name}</strong>
      </p>
      <div className="field-row">
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as Link['type'])}>
            <option value="FS">Finish → Start (FS)</option>
            <option value="SS">Start → Start (SS)</option>
            <option value="FF">Finish → Finish (FF)</option>
            <option value="SF">Start → Finish (SF)</option>
          </select>
        </label>
        <label>
          Lag
          <input value={lag} placeholder="0" onChange={(e) => setLag(e.target.value)} aria-describedby="lag-help" />
        </label>
      </div>
      <p id="lag-help" className="muted small">Engine format: «2d», «-1d» (lead), «4h», «3ed» (elapsed days).</p>
      <Actions
        onCancel={props.onCancel}
        submit="Save"
        extra={
          <button type="button" className="btn danger" onClick={props.onDelete}>Delete link</button>
        }
      />
    </Modal>
  );
}

/** "Save changes?" before closing a project with unsaved work. */
export function ConfirmCloseDialog(props: { name: string; onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  return (
    <Modal title="Unsaved changes" onCancel={props.onCancel} onSubmit={props.onSave}>
      <p>Save the changes to «{props.name}» before closing it?</p>
      <Actions
        onCancel={props.onCancel}
        submit="Save and close"
        extra={
          <button type="button" className="btn danger" onClick={props.onDiscard}>Close without saving</button>
        }
      />
    </Modal>
  );
}

type ResAction = 'keep' | 'remove' | `to:${number}`;

/**
 * "What if": copies the plan with resource changes (capacity, or a resource leaving and its
 * tasks going to someone else) and, by default, levels the copy so nobody is overallocated.
 */
export function ScenarioDialog(props: {
  snapshot: Snapshot;
  onCreate: (body: { name: string; changes: ResourceChange[]; level: boolean }) => void;
  onCancel: () => void;
}) {
  const work = props.snapshot.resources.filter((r) => r.type === 'work');
  const [name, setName] = useState(`${props.snapshot.project.name} · escenario`);
  const [level, setLevel] = useState(true);
  const [rows, setRows] = useState<Record<number, { units: string; action: ResAction }>>(() =>
    Object.fromEntries(work.map((r) => [r.uid, { units: String(Math.round(r.maxUnits * 100)), action: 'keep' as ResAction }])),
  );
  const set = (uid: number, change: Partial<{ units: string; action: ResAction }>) => setRows({ ...rows, [uid]: { ...rows[uid], ...change } });
  const changes: ResourceChange[] = work.flatMap((r) => {
    const row = rows[r.uid];
    const units = Number(row.units);
    const capChanged = Number.isFinite(units) && units !== Math.round(r.maxUnits * 100);
    const removed = row.action !== 'keep';
    if (!capChanged && !removed) return [];
    return [{
      resourceUid: r.uid,
      maxUnits: capChanged && !removed ? `${units}%` : null,
      reassignTo: row.action.startsWith('to:') ? Number(row.action.slice(3)) : null,
      remove: removed,
    }];
  });
  return (
    <Modal title="New scenario" wide onCancel={props.onCancel} onSubmit={() => props.onCreate({ name: name.trim(), changes, level })}>
      <p className="muted small">
        A copy of the plan is made; the original plan does not change. Then you can compare them and, if it helps, adopt the scenario as the plan.
      </p>
      <label>
        Scenario name
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      {work.length > 0 ? (
        <div className="assign-list" role="group" aria-label="People in the scenario">
          {work.map((r) => (
            <div key={r.uid} className={`assign-row${rows[r.uid].action !== 'keep' ? ' removed' : ''}`}>
              <span className="assign-name">
                <span className="ellipsis" title={r.name}>{r.name}</span>
              </span>
              <label className="assign-units">
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={rows[r.uid].units}
                  disabled={rows[r.uid].action !== 'keep'}
                  aria-label={`${r.name}'s capacity (%)`}
                  title="The person's capacity in the scenario: 100 % = one person full time, 200 % = two people."

                  onChange={(e) => set(r.uid, { units: e.target.value })}
                />
                %
              </label>
              <select value={rows[r.uid].action} onChange={(e) => set(r.uid, { action: e.target.value as ResAction })} aria-label={`What happens to ${r.name}`}>
                <option value="keep">Stays</option>
                {work.filter((o) => o.uid !== r.uid && rows[o.uid].action === 'keep').map((o) => (
                  <option key={o.uid} value={`to:${o.uid}`}>Leaves: their tasks go to {o.name}</option>
                ))}
                <option value="remove">Leaves: their tasks are left with no one</option>
              </select>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">The plan has no people; the scenario will be an exact copy.</p>
      )}
      <label className="check-row" title="Delays the tasks needed so that nobody has more work than available hours. This shows the scenario's realistic finish.">
        <input type="checkbox" checked={level} onChange={(e) => setLevel(e.target.checked)} />
        Level automatically so nobody is overallocated
      </label>
      <p className="muted small">
        {changes.length === 0 ? 'No changes in people: a copy to try changes by hand.' : `${changes.length} ${changes.length > 1 ? 'changes' : 'change'} in people.`}
      </p>
      <Actions onCancel={props.onCancel} submit="Create scenario" disabled={!name.trim()} />
    </Modal>
  );
}

/** Adopting a scenario replaces the plan it was copied from. */
export function DiscardScenarioDialog(props: { scenario: string; base: string; onDiscard: () => void; onCancel: () => void }) {
  return (
    <Modal title="Discard scenario" onCancel={props.onCancel} onSubmit={props.onDiscard}>
      <p>«{props.scenario}» closes without saving and you go back to «{props.base}», which did not change.</p>
      <p className="muted small">The changes made in the scenario are lost.</p>
      <Actions onCancel={props.onCancel} submit="Discard" danger />
    </Modal>
  );
}

export function AdoptDialog(props: { scenario: string; base: string; onAdopt: () => void; onCancel: () => void }) {
  return (
    <Modal title="Adopt scenario" onCancel={props.onCancel} onSubmit={props.onAdopt}>
      <p>
        «{props.scenario}» becomes the plan «{props.base}»: it takes its name and file, and the previous plan closes without saving its changes.
      </p>
      <p className="muted small">The file is not written until you save. If you change your mind, close without saving and open the file again.</p>
      <Actions onCancel={props.onCancel} submit="Adoptar como plan" />
    </Modal>
  );
}

/** The tasks a person is on, in plan order. */
function tasksOf(snapshot: Snapshot, resourceUid: number) {
  const on = new Set(snapshot.assignments.filter((a) => a.resourceUid === resourceUid).map((a) => a.taskUid));
  return snapshot.tasks.filter((t) => on.has(t.uid));
}

/**
 * Deleting a person (D-45): says which tasks they are on and whether those lose them or go to
 * someone else. Tasks that share their work keep it either way (D-41). One undo step.
 */
export function DeletePersonDialog(props: { person: Resource; snapshot: Snapshot; onDelete: (reassignTo: number | null) => void; onCancel: () => void }) {
  const { person, snapshot } = props;
  const tasks = useMemo(() => tasksOf(snapshot, person.uid), [snapshot, person.uid]);
  const open = tasks.filter((t) => t.percentComplete < 1);
  const others = snapshot.resources.filter((r) => r.uid !== person.uid && r.type === person.type);
  const [reassign, setReassign] = useState(false);
  const [to, setTo] = useState<number | null>(others[0]?.uid ?? null);
  const shown = tasks.slice(0, 8);
  const target = reassign && to != null ? others.find((r) => r.uid === to) : undefined;

  return (
    <Modal title={`Delete «${person.name}»`} onCancel={props.onCancel} onSubmit={() => props.onDelete(target ? target.uid : null)}>
      {tasks.length === 0 ? (
        <p>They are on no task. They are only removed from the plan's people.</p>
      ) : (
        <>
          <p>
            On <b>{tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}</b>
            {open.length < tasks.length ? ` (${open.length} not done)` : ''}. Deleting them removes them from all of these.
          </p>
          <ul className="person-tasks">
            {shown.map((t) => (
              <li key={t.uid}>
                <span className="muted">{t.id}</span>
                <span className="ellipsis" title={t.name}>{t.name}</span>
                {t.percentComplete >= 1 && <span className="muted small">done</span>}
              </li>
            ))}
            {tasks.length > shown.length && <li className="muted">and {tasks.length - shown.length} more</li>}
          </ul>
          <fieldset className="choice">
            <legend className="sr-only">What happens to their tasks</legend>
            <label>
              <input type="radio" name="after" checked={!reassign} onChange={() => setReassign(false)} />
              Take them off those tasks
            </label>
            <label className={others.length ? undefined : 'disabled'}>
              <input type="radio" name="after" checked={reassign} disabled={!others.length} onChange={() => setReassign(true)} />
              Give their tasks to
              <select aria-label="Person who gets their tasks" value={to ?? ''} disabled={!reassign || !others.length} onChange={(e) => setTo(Number(e.target.value))}>
                {others.map((r) => <option key={r.uid} value={r.uid}>{r.name}</option>)}
              </select>
            </label>
          </fieldset>
          <p className="muted small">
            On tasks that share the work among their people the hours are not lost: whoever stays does them, or the task gets longer if nobody is left. Ctrl+Z brings them back with all their tasks.
          </p>
        </>
      )}
      <Actions onCancel={props.onCancel} submit={target ? `Delete and give to ${target.name}` : 'Delete'} danger />
    </Modal>
  );
}

const MODES: { id: AssignMode; label: string; help: string }[] = [
  { id: 'add', label: 'Add', help: 'They join whoever is already on each task.' },
  { id: 'remove', label: 'Remove', help: 'They leave the tasks they are on; the rest stay.' },
  { id: 'replace', label: 'Replace', help: 'Each task keeps only these people.' },
];

/** People on several tasks at once (D-46): add, remove or replace, one undo step. Phases are skipped. */
export function BulkAssignDialog(props: {
  tasks: Task[];
  snapshot: Snapshot;
  onSave: (resourceUids: number[], mode: AssignMode) => void;
  onAddResource: (name: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { snapshot } = props;
  const leaves = props.tasks.filter((t) => !t.summary);
  const phases = props.tasks.length - leaves.length;
  const [mode, setMode] = useState<AssignMode>('add');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState('');
  const [newName, setNewName] = useState('');
  const [known, setKnown] = useState(() => new Set(snapshot.resources.map((r) => r.uid)));
  // a person created here comes back with the next snapshot: pick them
  useEffect(() => {
    const added = snapshot.resources.filter((r) => !known.has(r.uid)).map((r) => r.uid);
    if (!added.length) return;
    setPicked((p) => new Set([...p, ...added]));
    setKnown(new Set(snapshot.resources.map((r) => r.uid)));
  }, [snapshot.resources, known]);
  const count = useMemo(() => {
    const on = new Set(leaves.map((t) => t.uid));
    const m = new Map<number, number>();
    for (const a of snapshot.assignments) if (on.has(a.taskUid)) m.set(a.resourceUid, (m.get(a.resourceUid) ?? 0) + 1);
    return m;
  }, [snapshot.assignments, leaves]);
  const shown = snapshot.resources.filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const n = leaves.length;
  const tareas = `${n} ${n === 1 ? 'task' : 'tasks'}`;
  const submit =
    mode === 'add' ? `Add to ${tareas}` : mode === 'remove' ? `Remove from ${tareas}` : picked.size ? `Replace on ${tareas}` : `Leave ${tareas} with no people`;
  const toggle = (uid: number, on: boolean) => {
    const s = new Set(picked);
    if (on) s.add(uid);
    else s.delete(uid);
    setPicked(s);
  };

  return (
    <Modal title={`People on ${tareas}`} onCancel={props.onCancel} onSubmit={() => props.onSave([...picked], mode)} wide>
      <div className="chips" role="radiogroup" aria-label="What to do with the chosen people">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={`chip${mode === m.id ? ' active' : ''}`} onClick={() => setMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="muted small">{MODES.find((m) => m.id === mode)!.help} Tasks that share their work keep it: with more people they get shorter, with fewer they get longer.</p>
      {snapshot.resources.length > 6 && (
        <input type="search" className="search" placeholder="Filter people…" aria-label="Filter people" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      <div className="assign-list" role="group" aria-label="People">
        {snapshot.resources.length === 0 && <p className="muted">The plan has no people yet. Add one below.</p>}
        {shown.map((r) => {
          const c = count.get(r.uid) ?? 0;
          return (
            <div key={r.uid} className={`assign-row${picked.has(r.uid) ? ' on' : ''}`}>
              <label className="assign-name">
                <input type="checkbox" checked={picked.has(r.uid)} onChange={(e) => toggle(r.uid, e.target.checked)} />
                <span className="ellipsis" title={r.name}>{r.name}</span>
                <span className="muted small">{c === 0 ? 'on none' : c === n ? (n === 1 ? 'already on it' : `on all ${n}`) : `on ${c} of ${n}`}</span>
              </label>
            </div>
          );
        })}
      </div>
      <div className="field-row">
        <input placeholder="New person…" aria-label="New person's name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button
          type="button"
          className="btn"
          disabled={!newName.trim()}
          onClick={async () => {
            await props.onAddResource(newName.trim());
            setNewName('');
          }}
        >
          + Add to the plan
        </button>
      </div>
      {phases > 0 && <p className="muted small">{phases === 1 ? 'The selected phase is skipped' : `The ${phases} selected phases are skipped`}: their people come from their tasks.</p>}
      <Actions onCancel={props.onCancel} submit={submit} disabled={n === 0 || (mode !== 'replace' && picked.size === 0)} danger={mode !== 'add'} />
    </Modal>
  );
}
