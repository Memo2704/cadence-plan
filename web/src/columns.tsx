import type { Task, TaskChanges } from './api';
import { DAY, formatDate, hours, money, percent, toInputDate, withDay } from './time';

export type ViewChip = 'entry' | 'tracking' | 'baseline' | 'cost' | 'usage' | 'leveling';

export const CHIPS: { id: ViewChip; label: string }[] = [
  { id: 'entry', label: 'Entrada' },
  { id: 'tracking', label: 'Seguimiento' },
  { id: 'baseline', label: 'Línea base' },
  { id: 'cost', label: 'Costo' },
  { id: 'usage', label: 'Uso' },
  { id: 'leveling', label: 'Redistribución' },
];

export type Editor =
  | { type: 'text'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges }
  | { type: 'date'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges }
  | { type: 'number'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges };

export interface Column {
  id: string;
  label: string;
  /** width in rem so it scales with the user's font settings */
  width: number;
  align?: 'right' | 'center';
  render: (t: Task) => string;
  editor?: Editor;
  /** leaf-only edits (summaries are calculated by the engine) */
  leafOnly?: boolean;
  /** long text: edited in a wide, wrapping box over the cell instead of the cell's own width */
  long?: boolean;
}

const name: Column = {
  id: 'name',
  label: 'Nombre de la tarea',
  width: 17,
  long: true,
  render: (t) => t.name,
  editor: { type: 'text', get: (t) => t.name, set: (v) => ({ name: v }) },
};
const duration: Column = {
  id: 'duration',
  label: 'Duración',
  width: 6.5,
  render: (t) => t.durationText ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.durationText ?? '', set: (v) => ({ duration: v }) },
};
const start: Column = {
  id: 'start',
  label: 'Inicio',
  width: 6.5,
  render: (t) => formatDate(t.start),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.start), set: (v, t) => ({ start: withDay(t.start, v) }) },
};
const finish: Column = {
  id: 'finish',
  label: 'Fin',
  width: 6.5,
  render: (t) => formatDate(t.finish),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.finish), set: (v, t) => ({ finish: withDay(t.finish, v) }) },
};
const predecessors: Column = {
  id: 'pred',
  label: 'Predecesoras',
  width: 7,
  render: (t) => t.predecessorsText ?? '',
  editor: { type: 'text', get: (t) => t.predecessorsText ?? '', set: (v) => ({ predecessors: v }) },
};
const resources: Column = {
  id: 'res',
  label: 'Recursos',
  width: 11,
  render: (t) => t.resourceNames ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.resourceNames ?? '', set: (v) => ({ resourceNames: v }) },
};
const pct: Column = {
  id: 'pct',
  label: '% compl.',
  width: 5.5,
  align: 'right',
  render: (t) => percent(t.percentComplete),
  leafOnly: true,
  editor: {
    type: 'number',
    get: (t) => String(Math.round(t.percentComplete * 100)),
    set: (v) => ({ percentComplete: Math.min(100, Math.max(0, Number(v))) / 100 }),
  },
};
const date = (id: string, label: string, get: (t: Task) => number | null): Column => ({
  id,
  label,
  width: 6.5,
  render: (t) => formatDate(get(t)),
});
const variance: Column = {
  id: 'var',
  label: 'Var. fin',
  width: 5.5,
  align: 'right',
  render: (t) => {
    if (!t.baselineFinish) return '';
    const d = Math.round((t.finish - t.baselineFinish) / DAY);
    return d === 0 ? '0 d' : `${d > 0 ? '+' : ''}${d} d`;
  },
};
/** the engine schedules the task this much later (TaskSchedule); "5ed" = 5 elapsed days */
const levelingDelay: Column = {
  id: 'lvl',
  label: 'Retraso de redistribución',
  width: 8,
  align: 'right',
  render: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : ''),
  leafOnly: true,
  editor: { type: 'text', get: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : '0'), set: (v) => ({ levelingDelay: v.trim() || '0' }) },
};
const cost: Column = { id: 'cost', label: 'Costo', width: 7.5, align: 'right', render: (t) => money(t.cost) };
const work: Column = { id: 'work', label: 'Trabajo', width: 6.5, align: 'right', render: (t) => hours(t.workHours) };

export const COLUMNS: Record<ViewChip, Column[]> = {
  entry: [name, duration, start, finish, predecessors, resources],
  tracking: [name, pct, date('as', 'Comienzo real', (t) => t.actualStart), date('af', 'Fin real', (t) => t.actualFinish), duration, finish],
  baseline: [name, date('bs', 'Inicio LB', (t) => t.baselineStart), date('bf', 'Fin LB', (t) => t.baselineFinish), start, finish, variance],
  cost: [name, cost, work, resources],
  usage: [name, work, duration, start, finish],
  leveling: [name, levelingDelay, duration, start, finish, resources],
};
