// Typed client for the Cadence Plan backend (/api). Shapes mirror backend Dto.java.

export interface ProjectInfo {
  id: string;
  name: string;
  file: string | null;
  start: number;
  finish: number;
  dirty: boolean;
  hoursPerDay: number;
  manager: string | null;
  notes: string | null;
  /** label of the action Ctrl+Z would revert (null when there is none) */
  undoLabel: string | null;
  redoLabel: string | null;
  statusDate: number | null;
  /** id and name of the open plan this project is a scenario of (null for a normal plan) */
  scenarioOf: string | null;
  scenarioBaseName: string | null;
}

export interface Link {
  predecessorUid: number;
  type: 'FS' | 'SS' | 'FF' | 'SF';
  lag: number;
  /** the engine's text for the lag ("2 days"), null when there is none */
  lagText: string | null;
}

export interface Task {
  uid: number;
  id: number;
  parentUid: number | null;
  level: number;
  wbs: string;
  name: string;
  start: number;
  finish: number;
  duration: number;
  durationText: string | null;
  percentComplete: number;
  milestone: boolean;
  summary: boolean;
  critical: boolean;
  predecessorsText: string | null;
  predecessors: Link[];
  resourceNames: string | null;
  cost: number;
  workHours: number;
  baselineStart: number | null;
  baselineFinish: number | null;
  actualStart: number | null;
  actualFinish: number | null;
  constraintText: string | null;
  notes: string | null;
  calendarName: string | null;
  /** working-time millis the engine adds before the task starts (manual leveling) */
  levelingDelay: number;
  levelingDelayText: string | null;
  /** 0 fixed units, 1 fixed duration, 2 fixed work (SchedulingType) */
  taskType: number;
  effortDriven: boolean;
  /** the task's deadline, null when it has none */
  deadline: number | null;
  /** total slack in working-time millis: how much the task can slip without delaying the project */
  totalSlack: number;
  /** ConstraintType: 0 ASAP, 1 ALAP, 2 must start on, 3 must finish on, 4 SNET, 5 SNLT, 6 FNET, 7 FNLT */
  constraintType: number;
}

export interface Resource {
  uid: number;
  id: number;
  name: string;
  initials: string | null;
  type: 'work' | 'material';
  group: string | null;
  email: string | null;
  maxUnits: number;
  standardRateText: string | null;
  costPerUseText: string | null;
  workHours: number;
  cost: number;
}

export interface Assignment {
  taskUid: number;
  resourceUid: number;
  units: number;
  workHours: number;
  cost: number;
}

/** A dialog the desktop app would have shown; answered-* are confirmations the engine accepted/declined on its own. */
export interface EngineMessage {
  /** info: a Cadence Plan summary (e.g. what automatic leveling did), not an engine dialog */
  level: 'warning' | 'error' | 'answered-ok' | 'answered-no' | 'info';
  text: string;
}

export interface Snapshot {
  project: ProjectInfo;
  tasks: Task[];
  resources: Resource[];
  assignments: Assignment[];
  messages: EngineMessage[];
  /** tasks to select after the action (inserted or moved; moving gives tasks new uids) */
  focus: number[] | null;
}

/** Cumulative work in hours at date; actual is null after the status date. */
export interface TrackingPoint {
  date: number;
  planned: number;
  baseline: number;
  actual: number | null;
}

/** Tracking dashboard figures from the engine (work in hours; earned value is cost based). */
export interface Tracking {
  statusDate: number;
  totalWork: number;
  baselineWork: number;
  actualWork: number;
  plannedToDate: number;
  baselineToDate: number;
  bcws: number;
  bcwp: number;
  acwp: number;
  spi: number | null;
  cpi: number | null;
  /** the file's baseline has dates but no work per period: its curve is estimated from the dates */
  baselineEstimated: boolean;
  curve: TrackingPoint[];
}

export interface Bucket {
  start: number;
  end: number;
  workHours: number;
  capacityHours: number;
}

export interface Histogram {
  resourceUid: number;
  name: string;
  buckets: Bucket[];
}

/** Mi equipo (D-36): each person's work per period across the open plans (scenarios left out). */
export interface TeamLoad {
  starts: number[];
  ends: number[];
  members: TeamMember[];
  /** span of the plans included; null when no plan is open */
  dataStart: number | null;
  dataFinish: number | null;
}

export interface TeamMember {
  name: string;
  /** hours per period, all plans together */
  work: number[];
  /** hours the person can work per period (the largest of their calendars, not added up) */
  capacity: number[];
  projects: { projectId: string; projectName: string; resourceUid: number; work: number[] }[];
}

export interface FileEntry {
  name: string;
  size: number;
  modified: number;
}

/** Another plan file read to be inserted into the open one (D-58); start: its start, the default for its tasks */
export interface PlanInsertPreview {
  name: string;
  start: number;
  finish: number;
  tasks: number;
  phases: number;
  milestones: number;
  links: number;
  people: { name: string; inPlan: boolean; tasks: number; daysOff: number }[];
  notes: string[];
}

/** where: a new phase at the end (phaseName) or into a task of the plan, which becomes the phase */
export interface PlanInsertOptions {
  where: 'new' | 'into';
  phaseName?: string;
  intoUid?: number;
  start?: number;
  createPeople: boolean;
  keepFinish?: boolean;
}

/** a plan in the projects folder (by name) or a file from the computer */
export type PlanSource = { name: string } | { file: File };

/** add: they join each task; remove: they leave it; replace: each task keeps only them */
export type AssignMode = 'add' | 'remove' | 'replace';

export type TaskChanges = Partial<{
  name: string;
  duration: string;
  start: number;
  finish: number;
  percentComplete: number;
  predecessors: string;
  resourceNames: string;
  notes: string;
  calendar: string;
  levelingDelay: string;
  /** "120h", "15d": the engine spreads it over the assignments */
  work: string;
  taskType: number;
  effortDriven: boolean;
  /** a committed date (null: none); it does not move the plan */
  deadline: number | null;
}>;

/** A change to a work resource when creating a scenario (uids of the base plan). */
export interface ResourceChange {
  resourceUid: number;
  maxUnits?: string | null;
  reassignTo?: number | null;
  remove?: boolean;
}

export interface Totals {
  start: number;
  finish: number;
  cost: number;
  workHours: number;
  tasks: number;
}

export interface TaskDelta {
  uid: number | null;
  baseUid: number | null;
  id: number;
  name: string;
  summary: boolean;
  baseStart: number | null;
  baseFinish: number | null;
  start: number | null;
  finish: number | null;
  baseResources: string | null;
  resources: string | null;
  status: 'same' | 'changed' | 'added' | 'removed';
  basePercent: number | null;
  percent: number | null;
}

export interface ResourceDelta {
  name: string;
  baseWorkHours: number;
  workHours: number;
  baseOverallocated: boolean;
  overallocated: boolean;
  /** false when the scenario added or removed the resource */
  inBase: boolean;
  inScenario: boolean;
}

export interface Comparison {
  baseId: string;
  baseName: string;
  scenarioId: string;
  scenarioName: string;
  base: Totals;
  scenario: Totals;
  tasks: TaskDelta[];
  resources: ResourceDelta[];
  /** what the plan is compared with (D-50); baseTime: when that file was saved */
  kind: CompareAgainst;
  baseTime: number | null;
}

export type CompareAgainst = 'scenario' | 'saved' | 'baseline' | 'file';

export type AiProvider = 'openai' | 'copilot';

/** A chat model the assistant's service offers; tools: whether it can call tools (null = not said) */
export interface AiModel {
  id: string;
  name: string;
  tools: boolean | null;
}

/** Integration settings as the browser sees them: never the tokens, only whether one is stored. */
export interface IntegrationSettings {
  jira: {
    baseUrl: string | null;
    /** set: the token goes with it as Basic (Cloud: email + API token; Data Center: username + password) */
    user: string | null;
    hasToken: boolean;
    configured: boolean;
    /** an Atlassian Cloud address (*.atlassian.net) */
    cloud: boolean;
    /** issue fields compared with the plan's start and finish (D-38); end defaults to duedate */
    startField: string | null;
    endField: string;
  };
  ai: {
    baseUrl: string | null;
    model: string | null;
    /** openai: any OpenAI-compatible service; copilot: GitHub Copilot's API (D-35) */
    provider: AiProvider;
    /** Copilot-Integration-Id header; null = the default */
    integrationId: string | null;
    hasToken: boolean;
    configured: boolean;
  };
  /** where the server keeps them (outside the project and the repository) */
  file: string;
}

/** The assistant's answer: its words, what the proposal changes (latest: added by this message) and the proposal itself. */
export interface AssistantReply {
  session: string;
  scenarioId: string;
  reply: string;
  changes: string[];
  latest: string[];
  scenario: Snapshot;
}

export interface JiraIssue {
  key: string;
  summary: string;
  type: string | null;
  status: string | null;
  assignee: string | null;
  estimateHours: number | null;
  dueDate: number | null;
  /** issues that go before this one: «is blocked by», «depends on», «requires»… (D-56) */
  blockedBy: string[];
  /** issues that go after it: «blocks», «is needed by», «is required by»… (D-56) */
  blocks?: string[] | null;
  /** for a sub-task, the issue it belongs to (D-59) */
  parentKey?: string | null;
  url: string;
  /** Jira's status category: new | indeterminate | done */
  statusCategory?: string | null;
  spentHours?: number | null;
  remainingHours?: number | null;
  /** the dates compared with the plan (D-38), local midnight of that day */
  startDate?: number | null;
  endDate?: number | null;
  resolved?: number | null;
}

/**
 * One plan task with a Jira key against its ticket (D-38). Days are calendar days, Jira minus
 * plan. state: differs | late | ok | noDate | done | missing.
 */
export interface JiraDateItem {
  key: string;
  taskUid: number;
  taskId: number;
  taskName: string;
  planStart: number;
  planFinish: number;
  baselineFinish: number | null;
  percentComplete: number;
  issue: JiraIssue | null;
  jiraStart: number | null;
  jiraEnd: number | null;
  startDiffDays: number | null;
  endDiffDays: number | null;
  /** days since the plan's finish, when it passed and the work is not done */
  planLateDays: number | null;
  /** days since Jira's date, when it passed and the ticket is not done */
  jiraLateDays: number | null;
  state: 'differs' | 'late' | 'ok' | 'noDate' | 'done' | 'missing';
}

export interface JiraDates {
  today: number;
  startField: string | null;
  endField: string;
  items: JiraDateItem[];
  /** roadmap tickets no plan task carries */
  onlyInJira: JiraIssue[];
}

export interface JiraField {
  id: string;
  name: string;
  custom: boolean;
}

/** What refreshing one plan task from its Jira issue would change; "after" is null when Jira says nothing */
export interface JiraProgressItem {
  key: string;
  taskUid: number;
  taskName: string;
  issue: JiraIssue | null;
  percentBefore: number;
  percentAfter: number | null;
  workBefore: number;
  workAfter: number | null;
  action: 'update' | 'same' | 'skip' | 'missing';
  changes: string[];
}

export interface JiraPreviewItem {
  issue: JiraIssue;
  taskUid: number | null;
  action: 'new' | 'update' | 'same';
  changes: string[];
}

/**
 * group: summary task the new tasks go under, by name; groupUid instead: a plan task (an epic's
 * placeholder), named with groupKey if it has no key; startNotBefore: new tasks start no earlier
 * than that day (null: as soon as possible)
 */
export interface JiraImportBody {
  issues: JiraIssue[];
  group: string | null;
  createResources: boolean;
  startNotBefore?: number | null;
  groupUid?: number | null;
  groupKey?: string | null;
  /** keep groupUid's finish as its deadline before it becomes a phase (D-43) */
  keepFinish?: boolean;
  /** also set each task's % complete from Jira (done: 100 %); removeUids: tasks to delete, in the same undo step (D-44) */
  progress?: boolean;
  removeUids?: number[];
}

/** A task in an epic's phase whose issue is no longer in the epic (D-44) */
export interface JiraEpicGone {
  taskUid: number;
  taskId: number;
  key: string;
  name: string;
  percentComplete: number;
}

/** An epic's issues ready to import (D-42); taskUid: the plan task suggested for them, by key or name; group: name for a new phase */
export interface JiraEpic {
  epic: JiraIssue;
  items: JiraPreviewItem[];
  taskUid: number | null;
  matchedBy: 'key' | 'name' | null;
  group: string;
  /** tasks in the epic's phase whose issue left the epic (only when the phase carries its key) */
  gone: JiraEpicGone[];
}

export type MoveWhere = 'before' | 'after' | 'into';

/** Project information (desktop "Project Information" dialog); dates are epoch millis. */
export type ProjectChanges = Partial<{
  name: string;
  manager: string;
  notes: string;
  start: number;
  statusDate: number;
}>;

export type ResourceChanges = Partial<{
  name: string;
  initials: string;
  group: string;
  email: string;
  maxUnits: string;
  standardRate: string;
  costPerUse: string;
}>;

export class ApiError extends Error {}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError('Could not reach the engine. Is the backend running?');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(data?.error ?? `Error ${res.status}`);
  return data as T;
}

const p = (id: string) => `/projects/${encodeURIComponent(id)}`;

function planForm(source: PlanSource) {
  const form = new FormData();
  if ('file' in source) form.append('file', source.file);
  else form.append('name', source.name);
  return form;
}

export const api = {
  files: () => request<FileEntry[]>('GET', '/files'),
  recovery: () => request<FileEntry[]>('GET', '/recovery'),
  openRecovery: (file: string) => request<Snapshot>('POST', '/recovery/open', { file }),
  discardRecovery: (file: string) => request<void>('DELETE', `/recovery/${encodeURIComponent(file)}`),
  samples: () => request<FileEntry[]>('GET', '/samples'),
  openProjects: () => request<ProjectInfo[]>('GET', '/projects'),
  create: (name: string) => request<Snapshot>('POST', '/projects', { name }),
  open: (file: string) => request<Snapshot>('POST', '/projects/open', { file }),
  openSample: (file: string) => request<Snapshot>('POST', '/samples/open', { file }),
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<Snapshot>('POST', '/projects/upload', form);
  },
  insertPlanPreview: (id: string, source: PlanSource) => request<PlanInsertPreview>('POST', `${p(id)}/insert-plan/preview`, planForm(source)),
  insertPlan: (id: string, source: PlanSource, options: PlanInsertOptions) => {
    const form = planForm(source);
    form.append('options', JSON.stringify(options));
    return request<Snapshot>('POST', `${p(id)}/insert-plan`, form);
  },
  snapshot: (id: string) => request<Snapshot>('GET', p(id)),
  rename: (id: string, name: string) => request<Snapshot>('PATCH', p(id), { name }),
  updateProject: (id: string, changes: ProjectChanges) => request<Snapshot>('PATCH', p(id), changes),
  close: (id: string) => request<void>('DELETE', p(id)),
  save: (id: string, file?: string) => request<Snapshot>('POST', `${p(id)}/save`, file ? { file } : undefined),
  recalculate: (id: string) => request<Snapshot>('POST', `${p(id)}/recalculate`),
  undo: (id: string) => request<Snapshot>('POST', `${p(id)}/undo`),
  redo: (id: string) => request<Snapshot>('POST', `${p(id)}/redo`),
  downloadUrl: (id: string) => `/api${p(id)}/download`,
  exportUrl: (id: string) => `/api${p(id)}/export?format=xml`,

  addTask: (id: string, body: { name?: string; parentUid?: number; afterUid?: number }) =>
    request<Snapshot>('POST', `${p(id)}/tasks`, body),
  updateTask: (id: string, uid: number, changes: TaskChanges) =>
    request<Snapshot>('PATCH', `${p(id)}/tasks/${uid}`, changes),
  deleteTask: (id: string, uid: number) => request<Snapshot>('DELETE', `${p(id)}/tasks/${uid}`),
  deleteTasks: (id: string, uids: number[]) => request<Snapshot>('POST', `${p(id)}/tasks/delete`, { uids }),
  indentTasks: (id: string, uids: number[], delta: 1 | -1) => request<Snapshot>('POST', `${p(id)}/tasks/indent`, { uids, delta }),
  /** where: 'before' | 'after' the target as siblings, or 'into' as its last children */
  moveTasks: (id: string, uids: number[], targetUid: number, where: MoveWhere) =>
    request<Snapshot>('POST', `${p(id)}/tasks/move`, { uids, targetUid, where }),
  indent: (id: string, uid: number, delta: 1 | -1) =>
    request<Snapshot>('POST', `${p(id)}/tasks/${uid}/indent`, { delta }),

  addResource: (id: string, name?: string) => request<Snapshot>('POST', `${p(id)}/resources`, { name }),
  updateResource: (id: string, uid: number, changes: ResourceChanges) =>
    request<Snapshot>('PATCH', `${p(id)}/resources/${uid}`, changes),
  /** reassignTo: their tasks go to that person instead of losing them (D-45) */
  deleteResource: (id: string, uid: number, reassignTo?: number | null) =>
    request<Snapshot>('DELETE', `${p(id)}/resources/${uid}${reassignTo != null ? `?reassignTo=${reassignTo}` : ''}`),
  /** people on several tasks at once, one undo step (D-46) */
  assignPeople: (id: string, uids: number[], resourceUids: number[], mode: AssignMode) =>
    request<Snapshot>('POST', `${p(id)}/tasks/assign`, { uids, resourceUids, mode }),
  histogram: (id: string, uid: number, start: number, end: number, step: number) =>
    request<Histogram>('GET', `${p(id)}/resources/${uid}/histogram?start=${start}&end=${end}&step=${step}`),

  overallocations: (id: string) => request<Overallocation>('GET', `${p(id)}/overallocations`),
  createScenario: (id: string, body: { name?: string; changes?: ResourceChange[]; level?: boolean }) =>
    request<Snapshot>('POST', `${p(id)}/scenarios`, body),
  comparison: (id: string, against: CompareAgainst = 'scenario', file?: string) =>
    request<Comparison>('GET', `${p(id)}/comparison?against=${against}${file ? `&file=${encodeURIComponent(file)}` : ''}`),
  /** the plan as it is now becomes the baseline (D-50) */
  saveBaseline: (id: string) => request<Snapshot>('POST', `${p(id)}/baseline`),
  adopt: (id: string) => request<Snapshot>('POST', `${p(id)}/adopt`),
  settings: () => request<IntegrationSettings>('GET', '/settings'),
  /** token: undefined keeps the stored one, '' removes it; user: '' = personal access token (Bearer) */
  saveJira: (baseUrl: string, token?: string, user?: string) =>
    request<IntegrationSettings>('PUT', '/settings/jira', { baseUrl, ...(token === undefined ? {} : { token }), ...(user === undefined ? {} : { user }) }),
  jiraTest: () => request<{ user: string }>('POST', '/jira/test'),
  /** Jira's date fields (Target start, Target end…), to choose what the plan is compared with */
  jiraFields: () => request<JiraField[]>('GET', '/jira/fields'),
  saveJiraFields: (startField: string | null, endField: string | null) =>
    request<IntegrationSettings>('PUT', '/settings/jira/fields', { startField, endField }),
  /** read only: the plan's dates against its Jira tickets', plus the roadmap tickets not in the plan */
  jiraDates: (id: string, jql?: string) => request<JiraDates>('POST', `${p(id)}/jira/dates`, jql ? { jql } : {}),
  /** token: undefined keeps the stored one, '' removes it */
  saveAi: (ai: { baseUrl: string; model: string; provider: AiProvider; integrationId: string }, token?: string) =>
    request<IntegrationSettings>('PUT', '/settings/ai', token === undefined ? ai : { ...ai, token }),
  aiTest: () => request<{ reply: string }>('POST', '/ai/test'),
  /** the chat models the saved address and token give access to */
  aiModels: () => request<AiModel[]>('GET', '/ai/models'),
  /** a new proposal: the plan is copied into a scenario and the model works there */
  assistantStart: (id: string, message: string) => request<AssistantReply>('POST', `${p(id)}/assistant`, { message }),
  assistantSay: (session: string, message: string) =>
    request<AssistantReply>('POST', `/assistant/${encodeURIComponent(session)}`, { message }),
  /** replays the proposal on the plan as one undo step; answers with the plan */
  assistantAccept: (session: string) => request<Snapshot>('POST', `/assistant/${encodeURIComponent(session)}/accept`),
  assistantDiscard: (session: string) => request<Snapshot>('DELETE', `/assistant/${encodeURIComponent(session)}`),
  /** read only: searches Jira and says what importing each issue would change in the plan */
  jiraSearch: (id: string, jql: string, max: number) => request<JiraPreviewItem[]>('POST', `${p(id)}/jira/search`, { jql, max }),
  jiraImport: (id: string, body: JiraImportBody) => request<Snapshot>('POST', `${p(id)}/jira/import`, body),
  /** read only: an epic (key or link) and its issues, with what importing them would do */
  jiraEpic: (id: string, key: string) => request<JiraEpic>('POST', `${p(id)}/jira/epic`, { key }),
  /** read only: the current state in Jira of the plan's Jira tasks, and what refreshing them would change */
  jiraProgress: (id: string) => request<JiraProgressItem[]>('POST', `${p(id)}/jira/progress`),
  jiraProgressApply: (id: string, body: { issues: JiraIssue[]; updateWork: boolean; statusDate: number | null }) =>
    request<Snapshot>('POST', `${p(id)}/jira/progress/apply`, body),
  clearLeveling: (id: string) => request<Snapshot>('POST', `${p(id)}/leveling/clear`),
  /** automatic leveling: delays tasks until no labor resource (or only resourceUid) is overallocated */
  level: (id: string, resourceUid: number | null) =>
    request<Snapshot>('POST', `${p(id)}/leveling`, resourceUid == null ? {} : { resourceUid }),

  viewOptions: () => request<ViewOptions>('GET', '/views'),
  view: (id: string, filter: string, group: string) =>
    request<ViewResult>('GET', `${p(id)}/view?filter=${encodeURIComponent(filter)}&group=${encodeURIComponent(group)}`),

  tracking: (id: string) => request<Tracking>('GET', `${p(id)}/tracking`),
  team: (start: number, end: number, step: number) => request<TeamLoad>('GET', `/team?start=${start}&end=${end}&step=${step}`),
  calendars: (id: string) => request<CalendarList>('GET', `${p(id)}/calendars`),
  calendarDays: (id: string, key: string, start: number, end: number) =>
    request<CalendarDay[]>('GET', `${p(id)}/calendars/${encodeURIComponent(key)}/days?start=${start}&end=${end}`),
  setWeekDays: (id: string, key: string, days: number[], mode: DayMode, hours?: TimeRange[]) =>
    request<Snapshot>('PUT', `${p(id)}/calendars/${encodeURIComponent(key)}/week`, { days, mode, hours }),
  setDays: (id: string, key: string, start: number, end: number, mode: DayMode, hours?: TimeRange[]) =>
    request<Snapshot>('PUT', `${p(id)}/calendars/${encodeURIComponent(key)}/days`, { start, end, mode, hours }),
  /** days (midnight UTC) become non-working days of the calendar, in one undo step (D-52) */
  addHolidays: (id: string, key: string, days: number[]) =>
    request<Snapshot>('POST', `${p(id)}/calendars/${encodeURIComponent(key)}/holidays`, { days }),
  createCalendar: (id: string, name: string, copyFrom?: string) =>
    request<Snapshot>('POST', `${p(id)}/calendars`, { name, copyFrom }),
  renameCalendar: (id: string, key: string, name: string) =>
    request<Snapshot>('PATCH', `${p(id)}/calendars/${encodeURIComponent(key)}`, { name }),
  setProjectCalendar: (id: string, key: string) => request<Snapshot>('PUT', `${p(id)}/calendar`, { key }),
  /** several resources based on one calendar, one undo step */
  setResourcesBaseCalendar: (id: string, uids: number[], base: string) =>
    request<Snapshot>('PUT', `${p(id)}/resources/calendar`, { uids, base }),
  setResourceBaseCalendar: (id: string, uid: number, base: string) =>
    request<Snapshot>('PUT', `${p(id)}/resources/${uid}/calendar`, { base }),
};

/** Days where a resource's scheduled work exceeds its calendar capacity. */
export interface Overallocation {
  resources: { resourceUid: number; name: string; periods: { start: number; end: number; peakHours: number; capacityHours: number }[]; taskUids: number[] }[];
  taskUids: number[];
}

/** A filter or grouping defined by the engine (view.xml); name is its localized label. */
export interface ViewOption {
  id: string;
  name: string;
}

export interface ViewOptions {
  filters: ViewOption[];
  groupers: ViewOption[];
}

export interface Group {
  /** group names, one per grouping level */
  path: string[];
  taskUids: number[];
}

export interface ViewResult {
  filter: { id: string; matches: number[]; showEmptySummaries: boolean } | null;
  groups: Group[] | null;
}

/** "default" = inherit from the base calendar / standard week; "nonworking"; "hours" = custom ranges. */
export type DayMode = 'default' | 'nonworking' | 'hours';

/** "HH:mm"; an end of "00:00" means midnight of the next day. */
export interface TimeRange {
  start: string;
  end: string;
}

export interface WeekDay {
  /** 1 = Sunday … 7 = Saturday */
  dayNum: number;
  name: string;
  working: boolean;
  inherited: boolean;
  hours: TimeRange[];
}

export interface CalendarException {
  start: number;
  end: number;
  working: boolean;
  hours: TimeRange[];
}

export interface Calendar {
  /** "c<n>" base calendar, "r<resourceUid>" resource calendar */
  key: string;
  name: string;
  kind: 'base' | 'resource';
  resourceUid: number | null;
  resourceName: string | null;
  baseName: string | null;
  projectCalendar: boolean;
  usedBy: number;
  week: WeekDay[];
  exceptions: CalendarException[];
}

export interface CalendarList {
  projectCalendarKey: string | null;
  calendars: Calendar[];
}

export interface CalendarDay {
  date: number;
  working: boolean;
  exception: boolean;
  workMs: number;
  hours: TimeRange[];
}
