import type { Task, TaskChanges } from './api';
import { DAY, formatDate, hours, money, percent, toInputDate, withDay } from './time';

export type ViewChip = 'entry' | 'effort' | 'tracking' | 'baseline' | 'cost' | 'usage' | 'leveling';

export const CHIPS: { id: ViewChip; label: string; help: string }[] = [
  { id: 'entry', label: 'Entry', help: "To build the plan: each task's name, duration, dates, predecessors and people." },
  { id: 'effort', label: 'Effort', help: 'Work in man-days and hours next to duration, allocation and task type: what changes when you change the work.' },
  { id: 'tracking', label: 'Tracking', help: 'To record progress: % complete and actual start and finish dates.' },
  { id: 'baseline', label: 'Baseline', help: 'Compares the current dates with the baseline (the approved plan that was saved) and shows how many days each task is off.' },
  { id: 'cost', label: 'Cost', help: "Each task's cost and work, worked out from its people's rates." },
  { id: 'usage', label: 'Usage', help: 'Each task with its assignments below it: who, at what % and how many hours.' },
  { id: 'leveling', label: 'Leveling', help: 'Resolve overallocations (a person with more work than available hours) by delaying tasks, by hand or automatically.' },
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
  label: 'Task name',
  width: 17,
  long: true,
  help: "The task's name. Double-click or F2 to edit it. Tasks with an arrow are summaries (phases): their dates and totals come from the tasks they hold.",
  render: (t) => t.name,
  editor: { type: 'text', get: (t) => t.name, set: (v) => ({ name: v }) },
};
const duration: Column = {
  id: 'duration',
  label: 'Duration',
  width: 6.5,
  help: 'Working time the task lasts: «5d» = 5 days, «3h» = 3 hours, «2w» = 2 weeks, «0» = milestone. Days are counted with the calendar.',
  render: (t) => t.durationText ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.durationText ?? '', set: (v) => ({ duration: v }) },
};
const start: Column = {
  id: 'start',
  label: 'Start',
  width: 6.5,
  help: 'The calculated start date. If you type it, the task is pinned with the constraint «Start no earlier than».',
  render: (t) => formatDate(t.start),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.start), set: (v, t) => ({ start: withDay(t.start, v) }) },
};
const finish: Column = {
  id: 'finish',
  label: 'Finish',
  width: 6.5,
  help: 'The finish date worked out from the start, the duration and the calendar. Changing it changes the duration.',
  render: (t) => formatDate(t.finish),
  leafOnly: true,
  editor: { type: 'date', get: (t) => toInputDate(t.finish), set: (v, t) => ({ finish: withDay(t.finish, v) }) },
};
const deadline: Column = {
  id: 'deadline',
  label: 'Deadline',
  width: 6.5,
  help: 'A committed date (on phases too). It does not move the plan: the Gantt marks it and Risk warns if the expected finish passes it. Clear it to remove it.',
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
  label: 'Predecessors',
  width: 7,
  help: 'Tasks that must happen first, by number. «3» = starts when 3 finishes. «3SS» = they start together, «3FF» = they finish together. «3+2d» adds 2 days of lag. Separate several with «;».',
  render: (t) => t.predecessorsText ?? '',
  editor: { type: 'text', get: (t) => t.predecessorsText ?? '', set: (v) => ({ predecessors: v }) },
};
const resources: Column = {
  id: 'res',
  label: 'People',
  width: 11,
  help: 'Who does the task. «Ana[50%]» = Ana at half time. Double-click opens the people picker.',
  render: (t) => t.resourceNames ?? '',
  leafOnly: true,
  editor: { type: 'text', get: (t) => t.resourceNames ?? '', set: (v) => ({ resourceNames: v }) },
};
const pct: Column = {
  id: 'pct',
  label: '% done',
  width: 5.5,
  help: "The task's percent complete. Type the actual progress so tracking and the S-curve show it.",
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
  as: 'The date the task actually started. Filled in when progress is recorded.',
  af: 'The date the task actually finished. Filled in when it reaches 100 %.',
  bs: 'The start in the baseline: the approved plan saved for comparison.',
  bf: 'The finish in the baseline: the approved plan saved for comparison.',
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
  label: 'Finish var.',
  width: 5.5,
  help: 'Days between the current finish and the baseline finish. Positive = the task finishes later than approved.',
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
  label: 'Leveling delay',
  width: 8,
  help: 'How much the task is delayed so its people are not overallocated. «3ed» = 3 elapsed days (weekends count). 0 = no delay.',
  align: 'right',
  render: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : ''),
  leafOnly: true,
  editor: { type: 'text', get: (t) => (t.levelingDelay ? t.levelingDelayText ?? '' : '0'), set: (v) => ({ levelingDelay: v.trim() || '0' }) },
};
const cost: Column = { id: 'cost', label: 'Cost', width: 7.5, align: 'right', help: "The task's cost: hours of work times each person's rate, plus per-use costs.", render: (t) => money(t.cost) };
const work: Column = {
  id: 'work',
  label: 'Work',
  width: 6.5,
  align: 'right',
  help: 'Total effort in person-hours. Not the same as duration: 2 people full time for 5 days are 80 h of work.',
  render: (t) => hours(t.workHours),
};

const TASK_TYPES = [
  { value: '0', label: 'Fixed units' },
  { value: '1', label: 'Fixed duration' },
  { value: '2', label: 'Fixed work' },
];
/** what changes when work changes: the engine follows the task type, like the desktop task form */
const taskType: Column = {
  id: 'type',
  label: 'Task type',
  width: 8,
  help: 'What stays fixed when work, duration or units change. Fixed units: more work makes the task longer. Fixed duration: more work raises the allocation. Fixed work: more people make the task shorter.',
  render: (t) => (t.summary ? '' : TASK_TYPES[t.taskType]?.label ?? ''),
  leafOnly: true,
  editor: { type: 'select', options: TASK_TYPES, get: (t) => String(t.taskType), set: (v) => ({ taskType: Number(v) }) },
};
const effortDriven: Column = {
  id: 'driven',
  label: 'Effort driven',
  width: 7,
  help: 'Yes: adding or removing people keeps the total work and shares it (more people, less duration). No: each person added brings their own work.',
  align: 'center',
  render: (t) => (t.summary ? '' : t.effortDriven ? 'Yes' : 'No'),
  leafOnly: true,
  editor: {
    type: 'select',
    options: [
      { value: 'true', label: 'Yes' },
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
  canEdit: (t) => (t.resourceNames ? true : 'Assign someone to set the work: with no people, the task only has a duration'),
  editor: { type: 'text', get: (t) => `${Math.round(t.workHours * 100) / 100}h`, set: (v) => ({ work: /^\s*\d+([.,]\d+)?\s*$/.test(v) ? `${v.trim().replace(',', '.')}h` : v }) },
};
/** work over working time: 100% = one full-time person for the whole task */
const allocation: Column = {
  id: 'load',
  label: 'Allocation',
  width: 6,
  help: 'Work divided by duration: 100 % = one person full time for the whole task; 150 % = one and a half.',
  align: 'right',
  render: (t) => (t.summary || t.duration <= 0 || t.workHours <= 0 ? '' : percent(t.workHours / (t.duration / 3_600_000))),
};

export const COLUMNS: Record<ViewChip, Column[]> = {
  entry: [name, duration, start, finish, predecessors, resources],
  effort: [name, workEdit, duration, allocation, taskType, effortDriven, resources],
  tracking: [name, pct, date('as', 'Actual start', (t) => t.actualStart), date('af', 'Actual finish', (t) => t.actualFinish), duration, finish, deadline],
  baseline: [name, date('bs', 'Baseline start', (t) => t.baselineStart), date('bf', 'Baseline finish', (t) => t.baselineFinish), start, finish, deadline, variance],
  cost: [name, cost, work, resources],
  usage: [name, work, duration, start, finish],
  leveling: [name, levelingDelay, duration, start, finish, resources],
};
