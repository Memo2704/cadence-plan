import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons';
import type { Resource, ResourceChanges, Snapshot } from '../api';
import { makeScale } from '../scale';
import { hours, money, percent } from '../time';
import { DeletePersonDialog } from './Dialogs';
import { Histogram } from './Histogram';

interface Props {
  snapshot: Snapshot;
  version: number;
  onAdd: () => void;
  onDelete: (uid: number, reassignTo: number | null) => void;
  onEdit: (uid: number, changes: ResourceChanges) => Promise<boolean>;
}

interface Col {
  id: keyof ResourceChanges | 'work' | 'cost' | 'type';
  label: string;
  width: number;
  get: (r: Resource) => string;
  editable?: boolean;
  align?: 'right';
  help?: string;
}

const COLS: Col[] = [
  { id: 'name', label: 'Name', width: 12, get: (r) => r.name, editable: true, help: "The person's, team's or material's name. It is the one used in the tasks' People column." },
  { id: 'initials', label: 'Initials', width: 5, get: (r) => r.initials ?? '', editable: true, help: 'An optional short form of the name.' },
  { id: 'type', label: 'Type', width: 6, get: (r) => (r.type === 'material' ? 'Material' : 'Work'), help: 'Work: people or teams who bring hours and have a calendar. Material: consumables counted by quantity (never overallocated).' },
  { id: 'group', label: 'Group', width: 8, get: (r) => r.group ?? '', editable: true, help: 'Team or department, free text. Used to group and filter.' },
  { id: 'maxUnits', label: 'Max. capacity', width: 7, get: (r) => percent(r.maxUnits), editable: true, align: 'right', help: 'How much they can work at once: 100 % = one person full time, 50 % = half time, 300 % = a team of three. Above this the person is overallocated.' },
  { id: 'standardRate', label: 'Standard rate', width: 8, get: (r) => r.standardRateText ?? '', editable: true, align: 'right', help: "Price per hour of work, e.g. «$25/hour». The tasks' cost is worked out with it." },
  { id: 'costPerUse', label: 'Cost/use', width: 7, get: (r) => r.costPerUseText ?? '', editable: true, align: 'right', help: 'A fixed cost added each time the person is assigned to a task, on top of the hours (e.g. travel).' },
  { id: 'work', label: 'Work', width: 6.5, get: (r) => hours(r.workHours), align: 'right', help: 'Total hours assigned, across all their tasks.' },
  { id: 'cost', label: 'Cost', width: 7.5, get: (r) => money(r.cost), align: 'right', help: "The person's total cost in the plan: hours times rate, plus per-use costs." },
];

export function ResourcesView({ snapshot, version, onAdd, onDelete, onEdit }: Props) {
  const [selected, setSelected] = useState<number | null>(snapshot.resources[0]?.uid ?? null);
  const [editing, setEditing] = useState<{ uid: number; col: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const span = snapshot.project.finish - snapshot.project.start;
  const scale = useMemo(
    () => makeScale(snapshot.project.start, snapshot.project.finish, span > 400 * 86_400_000 ? 2 : span > 120 * 86_400_000 ? 4 : 8),
    [snapshot.project.start, snapshot.project.finish, span],
  );
  useEffect(() => {
    if (selected != null && !snapshot.resources.some((r) => r.uid === selected)) setSelected(snapshot.resources[0]?.uid ?? null);
  }, [snapshot.resources, selected]);

  const commit = async (r: Resource, c: Col, value: string) => {
    setEditing(null);
    if (value !== c.get(r)) await onEdit(r.uid, { [c.id]: value } as ResourceChanges);
  };
  const width = `${COLS.reduce((s, c) => s + c.width, 0) + 3}rem`;

  return (
    <div className="resources-view">
      <div className="toolbar">
        <button className="btn" onClick={onAdd} title="Adds a new person to the plan (it also works for a team or a material)."><Icon name="plus" /> Person</button>
        <button className="btn" disabled={selected == null} onClick={() => selected != null && setDeleting(selected)} title="Deletes the selected person. It first shows their tasks and lets you hand them to someone else. Ctrl+Z undoes it.">
          <Icon name="trash" /> Delete
        </button>
        <span className="muted hint">Double-click to edit. Rates and capacities use the engine's format (e.g. «50 %», «$25/hour»).</span>
      </div>
      <div className="res-table scroll" role="grid" aria-label="People">
        <div className="wbs-head static" style={{ width }} role="row">
          <div className="cell num">#</div>
          {COLS.map((c) => (
            <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${c.width}rem` }} role="columnheader" title={c.help ? `${c.label}: ${c.help}` : undefined}>
              <span className={c.help ? 'help-label' : undefined}>{c.label}</span>
            </div>
          ))}
        </div>
        {snapshot.resources.length === 0 && <div className="empty">No people. Use «Person» to add one.</div>}
        {snapshot.resources.map((r) => (
          <div key={r.uid} className={`wbs-row static${r.uid === selected ? ' selected' : ''}`} style={{ width }} role="row" onMouseDown={() => setSelected(r.uid)}>
            <div className="cell num">{r.id}</div>
            {COLS.map((c) => (
              <div
                key={c.id}
                className={`cell ${c.align ?? ''}${c.editable ? ' editable' : ''}`}
                style={{ width: `${c.width}rem` }}
                onDoubleClick={() => c.editable && setEditing({ uid: r.uid, col: c.id, value: c.get(r) })}
              >
                {editing?.uid === r.uid && editing.col === c.id ? (
                  <input
                    autoFocus
                    className="cell-input"
                    value={editing.value}
                    onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commit(r, c, editing.value);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    onBlur={() => commit(r, c, editing.value)}
                  />
                ) : (
                  <span className="ellipsis" title={c.get(r)}>{c.get(r)}</span>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      <section className="panel">
        <header className="panel-head">
          <h2>Workload</h2>
          <span className="muted">{snapshot.resources.find((r) => r.uid === selected)?.name ?? 'Select a person'}</span>
          <span className="legend"><i className="lg load" /> assigned <i className="lg overload" /> overallocated <i className="lg capacity" /> capacity</span>
        </header>
        <div className="hist-scroll scroll" ref={histRef}>
          {selected != null && snapshot.resources.some((r) => r.uid === selected) && (
            <Histogram projectId={snapshot.project.id} resourceUid={selected} scale={scale} version={version} height={170} axis />
          )}
        </div>
      </section>
      {deleting != null && snapshot.resources.some((r) => r.uid === deleting) && (
        <DeletePersonDialog
          person={snapshot.resources.find((r) => r.uid === deleting)!}
          snapshot={snapshot}
          onCancel={() => setDeleting(null)}
          onDelete={(reassignTo) => {
            const uid = deleting;
            setDeleting(null);
            onDelete(uid, reassignTo);
          }}
        />
      )}
    </div>
  );
}
