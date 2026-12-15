import { forwardRef, useMemo, useRef, useState } from 'react';
import type { JiraDateItem, Task } from '../api';
import { ROW_H, type Row, windowOf } from '../rows';
import type { Scale } from '../scale';
import { DAY, formatDate } from '../time';

export type DragKind = 'move' | 'resize';

interface Props {
  rows: Row[];
  scale: Scale;
  scrollTop: number;
  viewportHeight: number;
  selected: Set<number>;
  showBaseline: boolean;
  /** scenario view: where each changed task sat in the base plan ('added' for new tasks) */
  ghost?: Map<number, { start: number; finish: number } | 'added'>;
  /** Jira's end date of each task with a ticket (D-51), from the last Jira query */
  jira?: Map<number, JiraDateItem>;
  onScroll: (top: number, left: number) => void;
  onSelect: (uid: number, mode: SelectMode) => void;
  onDrag: (task: Task, kind: DragKind, days: number) => void;
  /** drag from a bar's link handle onto another task: predecessor → successor (FS) */
  onLink: (predecessorUid: number, successorUid: number) => void;
  onLinkClick: (predecessorUid: number, successorUid: number) => void;
}

export type SelectMode = 'single' | 'toggle' | 'range';
export const selectMode = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): SelectMode =>
  e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single';

interface Linking {
  from: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
}

interface Drag {
  uid: number;
  kind: DragKind;
  x0: number;
  dx: number;
}

const HEAD = 52;
const BAR_H = 14;

const LINK_TYPE: Record<string, string> = {
  FS: 'Finish → Start: the second starts when the first finishes',
  SS: 'Start → Start: they start together',
  FF: 'Finish → Finish: they finish together',
  SF: 'Start → Finish: the second finishes when the first starts',
};

export const Gantt = forwardRef<HTMLDivElement, Props>(function Gantt(props, ref) {
  const { rows, scale, scrollTop, viewportHeight, selected } = props;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [linking, setLinking] = useState<Linking | null>(null);
  const body = useRef<SVGSVGElement>(null);
  const moved = useRef(false);
  const { first, last } = windowOf(rows.length, scrollTop, viewportHeight);
  const height = rows.length * ROW_H;

  const rowOf = useMemo(() => {
    const m = new Map<number, number>();
    rows.forEach((r, i) => r.kind === 'task' && m.set(r.task.uid, i));
    return m;
  }, [rows]);

  const shift = (t: Task) => (drag && drag.uid === t.uid ? Math.round(drag.dx / scale.pxPerDay) * DAY : 0);
  const barStart = (t: Task) => t.start + (drag?.kind === 'move' ? shift(t) : 0);
  const barEnd = (t: Task) => t.finish + shift(t);

  const links = [];
  for (let i = first; i < last; i++) {
    const r = rows[i];
    if (r.kind !== 'task') continue;
    for (const l of r.task.predecessors) {
      const pi = rowOf.get(l.predecessorUid);
      if (pi === undefined) continue;
      const pr = rows[pi];
      if (pr.kind !== 'task') continue;
      links.push(linkElement(pr.task, pi, r.task, i, l.type));
    }
  }
  // links whose successor is below the window but predecessor is inside
  for (let i = last; i < rows.length && i < last + 200; i++) {
    const r = rows[i];
    if (r.kind !== 'task') continue;
    for (const l of r.task.predecessors) {
      const pi = rowOf.get(l.predecessorUid);
      if (pi === undefined || pi < first || pi >= last) continue;
      const pr = rows[pi];
      if (pr.kind === 'task') links.push(linkElement(pr.task, pi, r.task, i, l.type));
    }
  }

  function linkElement(p: Task, pi: number, s: Task, si: number, type: string) {
    const d = linkPath(p, pi, s, si, type);
    return (
      <g key={`${p.uid}-${s.uid}`} className="link-group" onClick={() => props.onLinkClick(p.uid, s.uid)}>
        <path className="link" d={d} markerEnd="url(#arrow)" />
        <path className="link-hit" d={d} data-tip={`${p.id}. ${p.name} → ${s.id}. ${s.name}\n${LINK_TYPE[type] ?? type}\nClick to change the type, add a lag or delete the link`} />
      </g>
    );
  }

  function linkPath(p: Task, pi: number, s: Task, si: number, type: string) {
    const fromEnd = type === 'FS' || type === 'FF';
    const toEnd = type === 'FF' || type === 'SF';
    const x1 = scale.x(fromEnd ? barEnd(p) : barStart(p));
    const x2 = scale.x(toEnd ? barEnd(s) : barStart(s)) + (toEnd ? 4 : -4);
    const y1 = pi * ROW_H + ROW_H / 2;
    const y2 = si * ROW_H + ROW_H / 2;
    const out = fromEnd ? x1 + 8 : x1 - 8;
    if (!toEnd && x2 >= out + 4 && fromEnd) return `M${x1},${y1} H${out} V${y2} H${x2}`;
    const mid = y1 + (y2 > y1 ? ROW_H / 2 : -ROW_H / 2);
    const back = toEnd ? x2 + 8 : x2 - 8;
    return `M${x1},${y1} H${out} V${mid} H${back} V${y2} H${x2}`;
  }

  const onPointerDown = (e: React.PointerEvent, t: Task) => {
    const mode = selectMode(e);
    props.onSelect(t.uid, mode);
    if (mode !== 'single') return;
    if (t.summary || e.button !== 0) return;
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const kind: DragKind = !t.milestone && e.clientX > rect.right - 8 ? 'resize' : 'move';
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ uid: t.uid, kind, x0: e.clientX, dx: 0 });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    moved.current = true;
    setDrag({ ...drag, dx: e.clientX - drag.x0 });
  };
  const onPointerUp = (t: Task) => {
    if (!drag) return;
    const days = Math.round(drag.dx / scale.pxPerDay);
    setDrag(null);
    if (moved.current && days !== 0) props.onDrag(t, drag.kind, days);
  };

  const svgPoint = (e: React.PointerEvent) => {
    const r = body.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const startLink = (e: React.PointerEvent, t: Task) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const pt = svgPoint(e);
    setLinking({ from: t.uid, x0: pt.x, y0: pt.y, x: pt.x, y: pt.y });
  };
  const moveLink = (e: React.PointerEvent) => linking && setLinking({ ...linking, ...svgPoint(e) });
  const endLink = (e: React.PointerEvent) => {
    if (!linking) return;
    const target = rows[Math.floor(svgPoint(e).y / ROW_H)];
    setLinking(null);
    if (target?.kind === 'task' && target.task.uid !== linking.from) props.onLink(linking.from, target.task.uid);
  };

  const today = Date.now();
  return (
    <div className="gantt scroll" ref={ref} onScroll={(e) => props.onScroll(e.currentTarget.scrollTop, e.currentTarget.scrollLeft)}>
      <svg className="gantt-head" width={scale.width} height={HEAD} role="presentation">
        {scale.top.map((t, i) => (
          <g key={i}>
            <rect x={t.x} y={0} width={t.w} height={HEAD / 2} className="tier" />
            <text x={t.x + 6} y={HEAD / 4 + 4} className="tier-label">{t.w > 40 ? t.label : ''}</text>
          </g>
        ))}
        {scale.bottom.map((t, i) => (
          <g key={i}>
            <rect x={t.x} y={HEAD / 2} width={t.w} height={HEAD / 2} className="tier" />
            <text x={t.x + t.w / 2} y={(HEAD * 3) / 4 + 4} className="tier-label" textAnchor="middle">{t.w >= 16 ? t.label : ''}</text>
          </g>
        ))}
      </svg>
      <svg ref={body} width={scale.width} height={height} className={`gantt-body${linking ? ' linking' : ''}`} role="img" aria-label="Gantt chart">
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className="arrowhead" />
          </marker>
        </defs>
        {scale.weekends.map((w, i) => <rect key={i} x={w.x} y={0} width={w.w} height={height} className="weekend" />)}
        {rows.slice(first, last).map((r, i) => {
          const y = (first + i) * ROW_H;
          return r.kind === 'task' && selected.has(r.task.uid) ? <rect key={`sel${r.key}`} x={0} y={y} width={scale.width} height={ROW_H} className="row-selected" /> : null;
        })}
        {today > scale.t0 && today < scale.t1 && (
          <line x1={scale.x(today)} x2={scale.x(today)} y1={0} y2={height} className="today" data-tip={`Today · ${formatDate(today)}`} />
        )}
        <g>{links}</g>
        {rows.slice(first, last).map((r, i) => {
          const idx = first + i;
          const y = idx * ROW_H;
          if (r.kind === 'group') {
            const x1 = scale.x(r.start);
            const w = Math.max(3, scale.x(r.finish) - x1);
            return (
              <g key={r.key}>
                <rect x={0} y={y} width={scale.width} height={ROW_H} className="group-band" />
                <rect x={x1} y={y + ROW_H / 2 - 2} width={w} height={4} rx={2} className="group-span" />
              </g>
            );
          }
          if (r.kind === 'assignment') {
            const x1 = scale.x(r.task.start);
            const x2 = scale.x(r.task.finish);
            return <rect key={r.key} x={x1} y={y + ROW_H / 2 - 3} width={Math.max(2, x2 - x1)} height={6} rx={3} className="bar-assignment" />;
          }
          const t = r.task;
          const x1 = scale.x(barStart(t));
          const x2 = scale.x(barEnd(t));
          const w = Math.max(3, x2 - x1);
          const by = y + (ROW_H - BAR_H) / 2;
          const label = props.showBaseline ? '' : t.resourceNames ?? '';
          const tip = [
            `${t.id}. ${t.name}`,
            `${formatDate(t.start)} → ${formatDate(t.finish)}${t.durationText ? ` (${t.durationText})` : ''}`,
            t.summary ? 'Phase: its dates come from the tasks it holds' : t.milestone ? 'Milestone' : `${Math.round(t.percentComplete * 100)} % complete`,
            t.resourceNames ? `People: ${t.resourceNames}` : '',
            t.critical ? "On the critical path: if it slips, the plan's finish slips" : '',
            t.deadline ? `Deadline: ${formatDate(t.deadline)}${t.finish > t.deadline ? ` (misses it by ${Math.max(1, Math.round((t.finish - t.deadline) / DAY))} d)` : ''}` : '',
            t.summary ? '' : 'Drag the bar to move it, or its right end to change the duration',
          ]
            .filter(Boolean)
            .join('\n');
          const g = props.ghost?.get(t.uid);
          return (
            <g key={r.key} className={`task${t.critical ? ' critical' : ''}${selected.has(t.uid) ? ' selected' : ''}${r.context ? ' context' : ''}${g === 'added' ? ' added' : ''}`}>
              {g && g !== 'added' && (
                <rect
                  x={scale.x(g.start)}
                  y={by - 3}
                  width={Math.max(3, scale.x(g.finish) - scale.x(g.start))}
                  height={BAR_H + 6}
                  rx={5}
                  className="bar-ghost"
                  data-tip={`Dates in the original plan: ${formatDate(g.start)} → ${formatDate(g.finish)}`}
                />
              )}
              {g === 'added' && <rect x={x1 - 3} y={by - 3} width={w + 6} height={BAR_H + 6} rx={6} className="bar-added" />}
              {props.showBaseline && t.baselineStart && t.baselineFinish && (
                <rect
                  x={scale.x(t.baselineStart)}
                  y={by + BAR_H + 1}
                  width={Math.max(2, scale.x(t.baselineFinish) - scale.x(t.baselineStart))}
                  height={4}
                  rx={2}
                  className="bar-baseline"
                  data-tip={`Baseline: ${formatDate(t.baselineStart)} → ${formatDate(t.baselineFinish)}`}
                />
              )}
              {t.milestone ? (
                <path
                  d={`M${x1},${by - 1} l8,8 l-8,8 l-8,-8 z`}
                  className="milestone"
                  data-tip={tip}
                  onPointerDown={(e) => onPointerDown(e, t)}
                  onPointerMove={onPointerMove}
                  onPointerUp={() => onPointerUp(t)}
                />
              ) : t.summary ? (
                <path
                  d={`M${x1},${by + 2} H${x1 + w} V${by + 12} l-5,-5 H${x1 + 5} l-5,5 z`}
                  className="summary-bar"
                  data-tip={tip}
                  onPointerDown={(e) => onPointerDown(e, t)}
                />
              ) : (
                <g onPointerDown={(e) => onPointerDown(e, t)} onPointerMove={onPointerMove} onPointerUp={() => onPointerUp(t)} className="bar-group" data-tip={tip}>
                  <rect x={x1} y={by} width={w} height={BAR_H} rx={BAR_H / 2} className="bar" />
                  {t.percentComplete > 0 && (
                    <rect x={x1} y={by} width={w * Math.min(1, t.percentComplete)} height={BAR_H} rx={BAR_H / 2} className="bar-progress" />
                  )}
                  <rect x={x1 + w - 6} y={by} width={8} height={BAR_H} className="bar-handle" />
                </g>
              )}
              {!t.summary && (
                <circle
                  cx={x2 + (t.milestone ? 14 : 8)}
                  cy={y + ROW_H / 2}
                  r={5}
                  className="link-handle"
                  data-tip="Drag this point onto another task to link them: the other one will start when this one finishes."
                  onPointerDown={(e) => startLink(e, t)}
                  onPointerMove={moveLink}
                  onPointerUp={endLink}
                />
              )}
              {t.deadline != null && <Deadline x={scale.x(t.deadline)} y={y} task={t} />}
              {props.jira?.get(t.uid)?.jiraEnd != null && <JiraMark x={scale.x(props.jira.get(t.uid)!.jiraEnd! + DAY - 1)} y={y} item={props.jira.get(t.uid)!} />}
              {label && scale.pxPerDay >= 4 && (
                <text x={x2 + (t.milestone ? 24 : 17)} y={y + ROW_H / 2 + 4} className="bar-label">{label}</text>
              )}
            </g>
          );
        })}
        {linking && <line x1={linking.x0} y1={linking.y0} x2={linking.x} y2={linking.y} className="link-drag" />}
      </svg>
    </div>
  );
});

/** A task's deadline: a flag on its row, red when the planned finish is after it (D-43). */
/** Jira's end date for the task's ticket (D-51): grey when it matches the plan, highlighted when not. */
function JiraMark({ x, y, item }: { x: number; y: number; item: JiraDateItem }) {
  const diff = item.endDiffDays ?? 0;
  const tip = `${item.key} in Jira: ${formatDate(item.jiraEnd)}`
    + (diff === 0 ? '. Same day as the plan.' : `. ${Math.abs(diff)} d ${diff > 0 ? 'after' : 'before'} the plan's finish (${formatDate(item.planFinish)}). The plan is not changed.`);
  return (
    <g className={`jira-mark${diff !== 0 ? ' off' : ''}`} data-tip={tip}>
      <line x1={x} y1={y + 3} x2={x} y2={y + ROW_H - 3} />
      <circle cx={x} cy={y + ROW_H / 2} r={3.5} />
    </g>
  );
}

function Deadline({ x, y, task }: { x: number; y: number; task: Task }) {
  const late = task.deadline != null && task.finish > task.deadline;
  const tip = `Deadline: ${formatDate(task.deadline)}` + (late ? `. The expected finish (${formatDate(task.finish)}) misses it by ${Math.max(1, Math.round((task.finish - (task.deadline ?? 0)) / DAY))} d.` : '. The expected finish meets it.');
  return (
    <g className={`deadline${late ? ' late' : ''}`} data-tip={tip}>
      <line x1={x} y1={y + 2} x2={x} y2={y + ROW_H - 2} />
      <path d={`M${x - 5},${y + 2} h10 l-5,7 z`} />
    </g>
  );
}
