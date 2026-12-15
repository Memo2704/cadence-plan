import type { Task, TaskChanges } from './api';
import { DAY, formatDate, hours, money, percent, toInputDate, withDay } from './time';

export type ViewChip = 'entry' | 'effort' | 'tracking' | 'baseline' | 'cost' | 'usage' | 'leveling';

export const CHIPS: { id: ViewChip; label: string; help: string }[] = [
  { id: 'entry', label: 'Entrada', help: 'Para crear el plan: nombre, duración, fechas, predecesoras y recursos de cada tarea.' },
  { id: 'effort', label: 'Esfuerzo', help: 'Trabajo en horas junto a la duración, dedicación y tipo de tarea: qué cambia cuando cambias el trabajo.' },
  { id: 'tracking', label: 'Seguimiento', help: 'Para registrar el avance: % completado y fechas reales de comienzo y fin.' },
  { id: 'baseline', label: 'Línea base', help: 'Compara las fechas actuales con las de la línea base (el plan aprobado guardado) y muestra cuántos días se desvía cada tarea.' },
  { id: 'cost', label: 'Costo', help: 'Costo y trabajo de cada tarea, calculados con las tarifas de sus recursos.' },
  { id: 'usage', label: 'Uso', help: 'Cada tarea con sus asignaciones debajo: qué recurso, a qué % y cuántas horas.' },
  { id: 'leveling', label: 'Redistribución', help: 'Resolver sobreasignaciones (un recurso con más trabajo que horas disponibles) retrasando tareas, a mano o automáticamente.' },
];

export type Editor =
  | { type: 'text'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges }
  | { type: 'date'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges; clearable?: boolean }
  | { type: 'number'; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges }
  | { type: 'select'; options: { value: string; label: string }[]; get: (t: Task) => string; set: (v: string, t: Task) => TaskChanges };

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
  /** what the column means, shown as the header's tooltip */
  help?: string;
  /** extra condition to edit this cell, with the reason shown when it does not hold */
  canEdit?: (t: Task) => true | string;
}

const name: Column = {
  id: 'name',
  label: 'Nombre de la tarea',
  width: 17,
  long: true,
  help: 'Nombre de la tarea. Doble clic o F2 para editarlo. Las tareas con flecha son resúmenes (fases): sus fechas y totales salen de las tareas que contienen.',
  render: (t) => t.name,
  editor: { type: 'text', get: (t) => t.name, set: (v) => ({ name: v }) },
};
const duration: Column = {
  id: 'duration',
  label: 'Duración',
  width: 6.5,
  help: 'Tiempo laborable que dura la tarea: «5d» = 5 días, «3h» = 3 horas, «2w» = 2 semanas, «0» = hito. Los días se cuentan según el calendario.',
  render: (t) => t.durationText ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.durationText ?? '', set: (v) => ({ duration: v }) },
};
const start: Column = {
  id: 'start',
  label: 'Inicio',
  width: 6.5,
  help: 'Fecha de comienzo calculada. Si la escribes a mano, la tarea queda fijada con la restricción «No comenzar antes del».',
  render: (t) => formatDate(t.start),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.start), set: (v, t) => ({ start: withDay(t.start, v) }) },
};
const finish: Column = {
  id: 'finish',
  label: 'Fin',
  width: 6.5,
  help: 'Fecha de fin calculada a partir del inicio, la duración y el calendario. Si la cambias, cambia la duración.',
  render: (t) => formatDate(t.finish),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.finish), set: (v, t) => ({ finish: withDay(t.finish, v) }) },
};
const deadline: Column = {
  id: 'deadline',
  label: 'Fecha límite',
  width: 6.5,
  help: 'Fecha comprometida (también en fases). No mueve el plan: el Gantt la marca y Riesgo avisa si el fin previsto la pasa. Bórrala para quitarla.',
  render: (t) => (t.deadline ? formatDate(t.deadline) : ''),
  editor: {
    type: 'date',
    clearable: true,
    get: (t) => toInputDate(t.deadline),
    set: (v, t) => ({ deadline: v ? withDay(t.deadline ?? t.finish, v) : null }),
  },
};
const predecessors: Column = {
  id: 'pred',
  label: 'Predecesoras',
  width: 7,
  help: 'Tareas que deben ocurrir antes, por su número. «3» = empieza cuando termina la 3. «3CC» = empiezan a la vez, «3FF» = terminan a la vez. «3+2d» añade 2 días de espera. Varias se separan con «;».',
  render: (t) => t.predecessorsText ?? '',
  editor: { type: 'text', get: (t) => t.predecessorsText ?? '', set: (v) => ({ predecessors: v }) },
};
const resources: Column = {
  id: 'res',
  label: 'Recursos',
  width: 11,
  help: 'Quién hace la tarea. «Ana[50%]» = Ana dedicada a media jornada. Doble clic abre el selector de recursos.',
  render: (t) => t.resourceNames ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.resourceNames ?? '', set: (v) => ({ resourceNames: v }) },
};
const pct: Column = {
  id: 'pct',
  label: '% compl.',
  width: 5.5,
  help: 'Porcentaje completado de la tarea. Escribe el avance real para que el seguimiento y la curva S lo reflejen.',
  align: 'right',
  render: (t) => percent(t.percentComplete),
  leafOnly: true,
  editor: {
    type: 'number',
    get: (t) => String(Math.round(t.percentComplete * 100)),
    set: (v) => ({ percentComplete: Math.min(100, Math.max(0, Number(v))) / 100 }),
  },
};
const DATE_HELP: Record<string, string> = {
  as: 'Fecha en que la tarea empezó de verdad. Se rellena al registrar avance.',
  af: 'Fecha en que la tarea terminó de verdad. Se rellena al llegar al 100 %.',
  bs: 'Inicio según la línea base: el plan aprobado que se guardó para comparar.',
  bf: 'Fin según la línea base: el plan aprobado que se guardó para comparar.',
};
const date = (id: string, label: string, get: (t: Task) => number | null): Column => ({
  id,
  label,
  help: DATE_HELP[id],
  width: 6.5,
  render: (t) => formatDate(get(t)),
});
const variance: Column = {
  id: 'var',
  label: 'Var. fin',
  width: 5.5,
  help: 'Días de diferencia entre el fin actual y el fin de la línea base. Positivo = la tarea termina más tarde de lo aprobado.',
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
  help: 'Cuánto se retrasa la tarea para que sus recursos no estén sobreasignados. «3ed» = 3 días transcurridos (cuentan fines de semana). 0 = sin retraso.',
  align: 'right',
  render: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : ''),
  leafOnly: true,
  editor: { type: 'text', get: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : '0'), set: (v) => ({ levelingDelay: v.trim() || '0' }) },
};
const cost: Column = { id: 'cost', label: 'Costo', width: 7.5, align: 'right', help: 'Costo de la tarea: horas de trabajo por la tarifa de cada recurso, más los costos por uso.', render: (t) => money(t.cost) };
const work: Column = {
  id: 'work',
  label: 'Trabajo',
  width: 6.5,
  align: 'right',
  help: 'Esfuerzo total en horas de persona. No es lo mismo que la duración: 2 personas a tiempo completo durante 5 días son 80 h de trabajo.',
  render: (t) => hours(t.workHours),
};

const TASK_TYPES = [
  { value: '0', label: 'Unidades fijas' },
  { value: '1', label: 'Duración fija' },
  { value: '2', label: 'Trabajo fijo' },
];
/** what changes when work changes: the engine follows the task type, like the desktop task form */
const taskType: Column = {
  id: 'type',
  label: 'Tipo de tarea',
  width: 8,
  help: 'Qué se mantiene fijo al cambiar el trabajo, la duración o las unidades. Unidades fijas: más trabajo alarga la tarea. Duración fija: más trabajo sube la dedicación. Trabajo fijo: más personas acortan la tarea.',
  render: (t) => (t.summary ? '' : TASK_TYPES[t.taskType]?.label ?? ''),
  leafOnly: true,
  editor: { type: 'select', options: TASK_TYPES, get: (t) => String(t.taskType), set: (v) => ({ taskType: Number(v) }) },
};
const effortDriven: Column = {
  id: 'driven',
  label: 'Condicionada por el esfuerzo',
  width: 7,
  help: 'Sí: al añadir o quitar recursos, el trabajo total se mantiene y se reparte (más personas, menos duración). No: cada recurso añadido suma su propio trabajo.',
  align: 'center',
  render: (t) => (t.summary ? '' : t.effortDriven ? 'Sí' : 'No'),
  leafOnly: true,
  editor: {
    type: 'select',
    options: [
      { value: 'true', label: 'Sí' },
      { value: 'false', label: 'No' },
    ],
    get: (t) => String(t.effortDriven),
    set: (v) => ({ effortDriven: v === 'true' }),
  },
};
/** effort in hours; the engine spreads it over the task's assignments */
const workEdit: Column = {
  ...work,
  leafOnly: true,
  canEdit: (t) => (t.resourceNames ? true : 'Asigna un recurso para indicar el trabajo: sin recursos, la tarea solo tiene duración'),
  editor: { type: 'text', get: (t) => `${Math.round(t.workHours * 100) / 100}h`, set: (v) => ({ work: /^\s*\d+([.,]\d+)?\s*$/.test(v) ? `${v.trim().replace(',', '.')}h` : v }) },
};
/** work over working time: 100% = one full-time person for the whole task */
const allocation: Column = {
  id: 'load',
  label: 'Dedicación',
  width: 6,
  help: 'Trabajo dividido entre la duración: 100 % = una persona a tiempo completo toda la tarea; 150 % = una y media.',
  align: 'right',
  render: (t) => (t.summary || t.duration <= 0 || t.workHours <= 0 ? '' : percent(t.workHours / (t.duration / 3_600_000))),
};

export const COLUMNS: Record<ViewChip, Column[]> = {
  entry: [name, duration, start, finish, predecessors, resources],
  effort: [name, workEdit, duration, allocation, taskType, effortDriven, resources],
  tracking: [name, pct, date('as', 'Comienzo real', (t) => t.actualStart), date('af', 'Fin real', (t) => t.actualFinish), duration, finish, deadline],
  baseline: [name, date('bs', 'Inicio LB', (t) => t.baselineStart), date('bf', 'Fin LB', (t) => t.baselineFinish), start, finish, deadline, variance],
  cost: [name, cost, work, resources],
  usage: [name, work, duration, start, finish],
  leveling: [name, levelingDelay, duration, start, finish, resources],
};
