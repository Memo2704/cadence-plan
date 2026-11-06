import { forwardRef, useEffect, useRef, useState } from 'react';
import type { Task, TaskChanges } from '../api';
import type { Column } from '../columns';
import { ROW_H, type Row, windowOf } from '../rows';
import { hours, percent } from '../time';

interface Props {
  rows: Row[];
  columns: Column[];
  selectedUid: number | null;
  collapsed: Set<number>;
  scrollTop: number;
  viewportHeight: number;
  onScroll: (top: number) => void;
  onSelect: (uid: number) => void;
  onToggle: (uid: number) => void;
  onToggleGroup: (key: string) => void;
  /** tasks with an overallocated resource */
  flagged?: Set<number>;
  onEdit: (uid: number, changes: TaskChanges) => Promise<boolean>;
  onKey: (e: React.KeyboardEvent) => void;
}

interface Editing {
  uid: number;
  col: string;
  value: string;
}

export const WbsTable = forwardRef<HTMLDivElement, Props>(function WbsTable(props, ref) {
  const { rows, columns, selectedUid, collapsed, scrollTop, viewportHeight } = props;
  const [editing, setEditing] = useState<Editing | null>(null);
  const { first, last } = windowOf(rows.length, scrollTop, viewportHeight);
  const totalWidth = `calc(3.2rem + ${columns.reduce((s, c) => s + c.width, 0)}rem)`;

  const startEdit = (t: Task, c: Column) => {
    if (!c.editor || (c.leafOnly && t.summary)) return;
    props.onSelect(t.uid);
    setEditing({ uid: t.uid, col: c.id, value: c.editor.get(t) });
  };

  const commit = async (t: Task, c: Column, value: string) => {
    setEditing(null);
    if (!c.editor || value === c.editor.get(t)) return;
    if (c.editor.type === 'date' && !value) return;
    await props.onEdit(t.uid, c.editor.set(value, t));
  };

  return (
    <div
      className="wbs scroll"
      ref={ref}
      tabIndex={0}
      role="treegrid"
      aria-label="Estructura de desglose del trabajo"
      onScroll={(e) => props.onScroll(e.currentTarget.scrollTop)}
      onKeyDown={(e) => {
        if (editing) return;
        if (e.key === 'F2' && selectedUid != null) {
          const t = rows.find((r) => r.kind === 'task' && r.task.uid === selectedUid);
          if (t?.kind === 'task') startEdit(t.task, columns[0]);
          e.preventDefault();
          return;
        }
        props.onKey(e);
      }}
    >
      <div className="wbs-head" style={{ width: totalWidth }} role="row">
        <div className="cell num" role="columnheader">#</div>
        {columns.map((c) => (
          <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${c.width}rem` }} role="columnheader" title={c.label}>
            {c.label}
          </div>
        ))}
      </div>
      {rows.length === 0 && <div className="empty">Sin tareas. Usa «+ Tarea» o la tecla Insert.</div>}
      <div style={{ height: rows.length * ROW_H, width: totalWidth, position: 'relative' }}>
        {rows.slice(first, last).map((r, i) => {
          const top = (first + i) * ROW_H;
          if (r.kind === 'group')
            return (
              <div key={r.key} className="wbs-row group-row" style={{ top, height: ROW_H }} role="row" aria-level={r.depth + 1} aria-expanded={!r.collapsed}>
                <div className="cell num" />
                <div className="cell group-cell" style={{ width: `calc(${totalWidth} - 3.2rem)` }}>
                  <span className="name" style={{ paddingLeft: `${r.depth * 1.1}rem` }}>
                    <button className="twisty" aria-label={r.collapsed ? 'Expandir grupo' : 'Contraer grupo'} onClick={() => props.onToggleGroup(r.key)}>
                      {r.collapsed ? '▸' : '▾'}
                    </button>
                    <span className="ellipsis" title={r.label}>{r.label}</span>
                    <span className="badge muted-badge">{r.count}</span>
                  </span>
                </div>
              </div>
            );
          if (r.kind === 'assignment')
            return (
              <div key={r.key} className="wbs-row assignment" style={{ top, height: ROW_H }} role="row">
                <div className="cell num" />
                {columns.map((c, ci) => (
                  <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${c.width}rem` }}>
                    {ci === 0 ? (
                      <span style={{ paddingLeft: `${(r.task.level + 1) * 1.1 + 1.3}rem` }} className="ellipsis" title={r.resource?.name}>
                        {r.resource?.name ?? '—'} <span className="muted">· {percent(r.assignment.units)}</span>
                      </span>
                    ) : c.id === 'work' ? (
                      hours(r.assignment.workHours)
                    ) : null}
                  </div>
                ))}
              </div>
            );
          const t = r.task;
          const selected = t.uid === selectedUid;
          const depth = r.indent ?? t.level;
          return (
            <div
              key={r.key}
              className={`wbs-row${selected ? ' selected' : ''}${t.summary ? ' summary' : ''}${t.critical ? ' critical' : ''}${r.context ? ' context' : ''}`}
              style={{ top, height: ROW_H }}
              role="row"
              aria-selected={selected}
              aria-level={t.level + 1}
              aria-expanded={r.hasChildren ? !collapsed.has(t.uid) : undefined}
              onMouseDown={() => props.onSelect(t.uid)}
            >
              <div className="cell num">{t.id}</div>
              {columns.map((c, ci) => {
                const isEditing = editing?.uid === t.uid && editing.col === c.id;
                const editable = !!c.editor && !(c.leafOnly && t.summary);
                return (
                  <div
                    key={c.id}
                    className={`cell ${c.align ?? ''}${editable ? ' editable' : ''}`}
                    style={{ width: `${c.width}rem` }}
                    onDoubleClick={() => startEdit(t, c)}
                  >
                    {isEditing ? (
                      <CellEditor
                        type={c.editor!.type}
                        value={editing.value}
                        onChange={(value) => setEditing({ ...editing, value })}
                        onCommit={(v) => commit(t, c, v)}
                        onCancel={() => setEditing(null)}
                      />
                    ) : ci === 0 ? (
                      <span className="name" style={{ paddingLeft: `${depth * 1.1}rem` }}>
                        {r.hasChildren ? (
                          <button
                            className="twisty"
                            aria-label={collapsed.has(t.uid) ? 'Expandir' : 'Contraer'}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={() => props.onToggle(t.uid)}
                          >
                            {collapsed.has(t.uid) ? '▸' : '▾'}
                          </button>
                        ) : (
                          <span className="twisty-spacer" />
                        )}
                        {t.milestone && <span className="diamond" aria-label="Hito">◆</span>}
                        {props.flagged?.has(t.uid) && (
                          <span className="overload-flag" title="Algún recurso de esta tarea está sobreasignado" aria-label="Recurso sobreasignado">⚠</span>
                        )}
                        <span className="ellipsis" title={t.name}>{t.name}</span>
                      </span>
                    ) : (
                      <span className="ellipsis" title={c.render(t)}>{c.render(t)}</span>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
});

function CellEditor(props: {
  type: 'text' | 'date' | 'number';
  value: string;
  onChange: (v: string) => void;
  onCommit: (v: string) => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) props.onCommit(props.value);
    else props.onCancel();
  };
  return (
    <input
      ref={input}
      className="cell-input"
      type={props.type}
      min={props.type === 'number' ? 0 : undefined}
      max={props.type === 'number' ? 100 : undefined}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}
