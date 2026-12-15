import { forwardRef, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import type { MoveWhere, Task, TaskChanges } from '../api';
import type { Column } from '../columns';
import { ROW_H, type Row, windowOf } from '../rows';
import { hours, percent } from '../time';
import { type SelectMode, selectMode } from './Gantt';

interface Props {
  rows: Row[];
  columns: Column[];
  selected: Set<number>;
  /** the row keyboard actions and F2 apply to */
  primaryUid: number | null;
  collapsed: Set<number>;
  scrollTop: number;
  viewportHeight: number;
  onScroll: (top: number) => void;
  onSelect: (uid: number, mode: SelectMode) => void;
  onToggle: (uid: number) => void;
  onToggleGroup: (key: string) => void;
  /** tasks with an overallocated resource */
  flagged?: Set<number>;
  onEdit: (uid: number, changes: TaskChanges) => Promise<boolean>;
  onKey: (e: React.KeyboardEvent) => void;
  /** the Resources column opens the picker instead of a text field */
  onPickResources: (task: Task) => void;
  /** rows can be dragged by their number (not in grouped views) */
  canDrag: boolean;
  onDropRows: (draggedUid: number, targetUid: number, where: MoveWhere) => void;
}

interface Editing {
  uid: number;
  col: string;
  value: string;
}

export const WbsTable = forwardRef<HTMLDivElement, Props>(function WbsTable(props, ref) {
  const { rows, columns, selected, primaryUid, collapsed, scrollTop, viewportHeight } = props;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dragUid, setDragUid] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ uid: number; where: MoveWhere } | null>(null);
  const { first, last } = windowOf(rows.length, scrollTop, viewportHeight);
  const [widths, setWidths] = useState<Record<string, number>>(loadWidths);
  const width = (c: Column) => widths[c.id] ?? c.width;
  const totalWidth = `calc(3.2rem + ${columns.reduce((s, c) => s + width(c), 0)}rem)`;
  const resize = (c: Column, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const x0 = e.clientX;
    const w0 = width(c);
    let latest = widths;
    const move = (ev: PointerEvent) => {
      const w = Math.round(Math.min(60, Math.max(3, w0 + (ev.clientX - x0) / rem)) * 4) / 4;
      latest = { ...latest, [c.id]: w };
      setWidths(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveWidths(latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startEdit = (t: Task, c: Column) => {
    if (!c.editor || (c.leafOnly && t.summary) || (c.canEdit && c.canEdit(t) !== true)) return;
    props.onSelect(t.uid, 'single');
    if (c.id === 'res') return props.onPickResources(t);
    setEditing({ uid: t.uid, col: c.id, value: c.editor.get(t) });
  };

  const commit = async (t: Task, c: Column, value: string) => {
    setEditing(null);
    if (!c.editor || value === c.editor.get(t)) return;
    if (c.editor.type === 'date' && !value && !c.editor.clearable) return;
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
        if (e.key === 'F2' && primaryUid != null) {
          const t = rows.find((r) => r.kind === 'task' && r.task.uid === primaryUid);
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
          <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${width(c)}rem` }} role="columnheader" title={c.help ? `${c.label}: ${c.help}` : c.label}>
            <span className={c.help ? 'help-label' : undefined}>{c.label}</span>
            <span
              className="col-resize"
              role="separator"
              aria-orientation="vertical"
              aria-label={`Ancho de «${c.label}»`}
              title="Arrastra para cambiar el ancho (doble clic: ancho inicial)"
              onPointerDown={(e) => resize(c, e)}
              onDoubleClick={() => {
                const { [c.id]: _, ...rest } = widths;
                setWidths(rest);
                saveWidths(rest);
              }}
            />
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
                      <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={14} />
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
                  <div key={c.id} className={`cell ${c.align ?? ''}`} style={{ width: `${width(c)}rem` }}>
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
          const isSelected = selected.has(t.uid);
          const depth = r.indent ?? t.level;
          const dropClass = drop?.uid === t.uid ? ` drop-${drop.where}` : '';
          return (
            <div
              key={r.key}
              className={`wbs-row${isSelected ? ' selected' : ''}${t.summary ? ' summary' : ''}${t.critical ? ' critical' : ''}${r.context ? ' context' : ''}${dropClass}`}
              style={{ top, height: ROW_H }}
              role="row"
              aria-selected={isSelected}
              aria-level={t.level + 1}
              aria-expanded={r.hasChildren ? !collapsed.has(t.uid) : undefined}
              onMouseDown={(e) => {
                const mode = selectMode(e);
                // keep a multi-selection on plain mousedown so it can be dragged; a click narrows it
                if (mode === 'single' && isSelected && selected.size > 1) return;
                props.onSelect(t.uid, mode);
              }}
              onClick={(e) => selectMode(e) === 'single' && selected.size > 1 && props.onSelect(t.uid, 'single')}
              onDragOver={(e) => {
                if (dragUid == null || !props.canDrag) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const y = (e.clientY - rect.top) / rect.height;
                const where: MoveWhere = t.summary && y > 0.3 && y < 0.7 ? 'into' : y < 0.5 ? 'before' : 'after';
                if (drop?.uid !== t.uid || drop.where !== where) setDrop({ uid: t.uid, where });
              }}
              onDragLeave={() => drop?.uid === t.uid && setDrop(null)}
              onDrop={(e) => {
                e.preventDefault();
                if (dragUid != null && drop && drop.uid !== dragUid) props.onDropRows(dragUid, drop.uid, drop.where);
                setDrop(null);
                setDragUid(null);
              }}
            >
              <div
                className={`cell num${props.canDrag ? ' drag-handle' : ''}`}
                draggable={props.canDrag}
                title={props.canDrag ? 'Arrastra para mover la tarea (o la selección)' : undefined}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(t.uid));
                  setDragUid(t.uid);
                }}
                onDragEnd={() => {
                  setDragUid(null);
                  setDrop(null);
                }}
              >
                {t.id}
              </div>
              {columns.map((c, ci) => {
                const isEditing = editing?.uid === t.uid && editing.col === c.id;
                const blocked = c.canEdit && !(c.leafOnly && t.summary) ? c.canEdit(t) : true;
                const editable = !!c.editor && !(c.leafOnly && t.summary) && blocked === true;
                return (
                  <div
                    key={c.id}
                    className={`cell ${c.align ?? ''}${editable ? ' editable' : ''}`}
                    style={{ width: `${width(c)}rem` }}
                    onDoubleClick={() => startEdit(t, c)}
                    title={blocked !== true ? blocked : undefined}
                  >
                    {isEditing ? (
                      <CellEditor
                        long={c.long}
                        options={c.editor!.type === 'select' ? c.editor!.options : undefined}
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
                            <Icon name={collapsed.has(t.uid) ? 'chevronRight' : 'chevronDown'} size={14} />
                          </button>
                        ) : (
                          <span className="twisty-spacer" />
                        )}
                        {t.milestone && <span className="diamond" role="img" aria-label="Hito"><Icon name="diamond" size={10} /></span>}
                        {props.flagged?.has(t.uid) && (
                          <span className="overload-flag" title="Algún recurso de esta tarea está sobreasignado" role="img" aria-label="Recurso sobreasignado"><Icon name="alert" size={13} /></span>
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

const WIDTHS_KEY = 'cadence.columnWidths';

function loadWidths(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function saveWidths(w: Record<string, number>) {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(w));
  } catch {
    /* private mode: widths last for this session */
  }
}

function CellEditor(props: {
  long?: boolean;
  options?: { value: string; label: string }[];
  type: 'text' | 'date' | 'number' | 'select';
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
  if (props.long) return <LongTextEditor value={props.value} onChange={props.onChange} finish={finish} />;
  if (props.type === 'select')
    return (
      <select
        autoFocus
        className="cell-input"
        value={props.value}
        onChange={(e) => {
          if (done.current) return;
          done.current = true;
          props.onCommit(e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') finish(false);
          if (e.key === 'Enter') finish(true);
        }}
        onBlur={() => finish(false)}
      >
        {props.options?.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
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

/**
 * A long name in a 17rem cell was edited blind: a one-line input scrolled sideways, with all
 * the text selected. This box sits over the cell (fixed, so the table's scroll does not clip it),
 * is as wide as the screen allows, wraps and grows, and starts with the caret at the end.
 * Enter saves, Esc cancels; line breaks are not part of a task name.
 */
function LongTextEditor(props: { value: string; onChange: (v: string) => void; finish: (commit: boolean) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  useEffect(() => {
    const cell = box.current?.parentElement?.getBoundingClientRect();
    if (!cell) return;
    const width = Math.max(cell.width, Math.min(44 * 16, window.innerWidth - cell.left - 16));
    setPlace({ left: cell.left, top: cell.top, width });
  }, []);
  useEffect(() => {
    const t = box.current;
    if (!t || !place) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, [place]);
  useEffect(() => {
    const t = box.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
  }, [props.value, place]);
  return (
    <textarea
      ref={box}
      className="cell-input long-editor"
      style={place ?? { visibility: 'hidden' }}
      rows={1}
      value={props.value}
      aria-label="Nombre de la tarea"
      onChange={(e) => props.onChange(e.target.value.replace(/[\r\n]+/g, ' '))}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          props.finish(true);
        }
        if (e.key === 'Escape') props.finish(false);
      }}
      onBlur={() => props.finish(true)}
    />
  );
}
