import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { api, type IntegrationSettings, type JiraDateItem, type JiraDates, type JiraEpic, type JiraField, type JiraIssue, type Snapshot, type Task } from '../api';
import { Icon } from '../icons';
import { formatDate } from '../time';
import { type Status, Tile } from './TrackingView';

/**
 * Jira (D-38): the plan's dates against its tickets', read only. A task belongs to a ticket when
 * its name starts with the key («WEB-123 …»). When Jira's date is not the plan's, or the date
 * has passed and the work is not done, the task is listed here, apart: the plan's dates are never
 * changed, and nothing is written to Jira.
 */

type Run = (job: () => Promise<unknown>) => Promise<boolean>;

interface Props {
  snapshot: Snapshot;
  version: number;
  run: Run;
  integrations: IntegrationSettings | null;
  onIntegrations: (s: IntegrationSettings) => void;
  onSettings: () => void;
  onOpenTask: (uid: number) => void;
  /** opens Import from Jira with this query */
  onImport: (jql: string) => void;
  /** opens Import from Jira on its epic tab, looking up this epic if given */
  onImportEpic: (key?: string) => void;
}

/** last answer per plan, so going to another section and back does not ask Jira again */
const cache = new Map<string, { data: JiraDates; at: number; version: number; jql: string }>();
const DUE = 'duedate';

const roadmapKey = (name: string) => `cadence.jira.roadmap.${name}`;

/** The plan's last answer from Jira (D-51: also drawn on the Gantt), or null before the first query. */
export function cachedJiraDates(projectId: string) {
  return cache.get(projectId)?.data ?? null;
}

/** Asks Jira for the plan's dates with its roadmap query and keeps the answer for this section too. */
export async function loadJiraDates(projectId: string, planName: string, version: number) {
  const jql = (localStorage.getItem(roadmapKey(planName)) ?? '').trim();
  const data = await api.jiraDates(projectId, jql || undefined);
  cache.set(projectId, { data, at: Date.now(), version, jql });
  return data;
}

/** what changed in Jira for one of the plan's epics since it was imported (D-44) */
interface EpicCheck {
  added: number;
  closed: number;
  changed: number;
  gone: number;
  error?: string;
}
/** last check per plan, like the dates' cache */
const epicCache = new Map<string, { checks: Record<string, EpicCheck>; version: number }>();

const countEpic = (e: JiraEpic): EpicCheck => {
  const updates = e.items.filter((i) => i.action === 'update');
  const closed = updates.filter((i) => i.changes.some((c) => c.startsWith('closed in Jira'))).length;
  return { added: e.items.filter((i) => i.action === 'new').length, closed, changed: updates.length - closed, gone: e.gone.length };
};

export function JiraView({ snapshot, version, run, integrations, onIntegrations, onSettings, onOpenTask, onImport, onImportEpic }: Props) {
  const p = snapshot.project;
  const cached = cache.get(p.id);
  const [data, setData] = useState<JiraDates | null>(cached?.data ?? null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(cached?.at ?? null);
  const [fetchedVersion, setFetchedVersion] = useState<number | null>(cached?.version ?? null);
  const [jql, setJql] = useState(() => cached?.jql ?? localStorage.getItem(roadmapKey(p.name)) ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<JiraField[] | null>(null);
  const [fieldsError, setFieldsError] = useState<string | null>(null);
  const configured = !!integrations?.jira.configured;

  const withKey = useMemo(() => snapshot.tasks.filter((t) => JIRA_KEY.test(t.name)).length, [snapshot.tasks]);
  /** phases named with a Jira key: the plan's epics (D-42). One inside another is a task with its sub-tasks (D-59), checked with its epic. */
  const epics = useMemo(() => {
    const keyed = new Set(snapshot.tasks.filter((t) => t.summary && JIRA_KEY.test(t.name)).map((t) => t.uid));
    const parent = new Map(snapshot.tasks.map((t) => [t.uid, t.parentUid]));
    const inside = (t: Task) => {
      for (let p = t.parentUid; p != null; p = parent.get(p) ?? null) if (keyed.has(p)) return true;
      return false;
    };
    return snapshot.tasks.filter((t) => keyed.has(t.uid) && !inside(t)).map((t) => ({ task: t, key: t.name.match(/[A-Z][A-Z0-9_]*-\d+/)![0] }));
  }, [snapshot.tasks]);
  const [epicChecks, setEpicChecks] = useState<Record<string, EpicCheck> | null>(epicCache.get(p.id)?.checks ?? null);
  const [checkingEpics, setCheckingEpics] = useState(false);
  const epicsStale = epicCache.get(p.id) != null && epicCache.get(p.id)!.version !== version;

  /** what changed in each epic: GET only, nothing in the plan changes until a review is applied */
  const checkEpics = (keys = epics.map((e) => e.key)) => {
    if (keys.length === 0) return;
    setCheckingEpics(true);
    Promise.all(
      keys.map((k) =>
        api.jiraEpic(p.id, k).then(
          (e) => [k, countEpic(e)] as const,
          (err) => [k, { added: 0, closed: 0, changed: 0, gone: 0, error: err instanceof Error ? err.message : String(err) }] as const,
        ),
      ),
    ).then((results) => {
      const checks = { ...(epicCache.get(p.id)?.checks ?? {}), ...Object.fromEntries(results) };
      epicCache.set(p.id, { checks, version });
      setEpicChecks(checks);
      setCheckingEpics(false);
    });
  };

  // after changes made from this section (an epic's review applied), look again
  useEffect(() => {
    if (epicsStale && epicCache.get(p.id)) checkEpics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const query = (q = jql) => {
    setLoading(true);
    setError(null);
    checkEpics();
    localStorage.setItem(roadmapKey(p.name), q.trim());
    api.jiraDates(p.id, q.trim() || undefined).then(
      (d) => {
        const at = Date.now();
        cache.set(p.id, { data: d, at, version, jql: q.trim() });
        setData(d);
        setFetchedAt(at);
        setFetchedVersion(version);
        setLoading(false);
      },
      (e) => {
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
  };

  // ask Jira once when the section opens (and nothing is cached): that is what the section is for
  useEffect(() => {
    if (configured && !cache.has(p.id) && (withKey > 0 || jql.trim())) query();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured, p.id]);

  useEffect(() => {
    if (!configured || fields) return;
    let live = true;
    api.jiraFields().then(
      (f) => live && setFields(f),
      (e) => live && setFieldsError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [configured, fields]);

  const setDateFields = (start: string | null, end: string | null) =>
    run(async () => {
      const s = await api.saveJiraFields(start, end);
      onIntegrations(s);
      cache.delete(p.id);
      query();
    });

  if (!configured) {
    return (
      <div className="not-available">
        <h2>Jira dates</h2>
        <p className="muted">
          Connect Jira to compare the plan's dates with its tickets'. It only reads from Jira: nothing changes there or in the plan's dates.
        </p>
        <button className="btn primary" onClick={onSettings}>
          <Icon name="sliders" /> Set up Jira
        </button>
      </div>
    );
  }

  const fieldName = (id: string | null) => {
    if (!id) return null;
    if (id === DUE) return 'Due date';
    return fields?.find((f) => f.id === id)?.name ?? id;
  };
  const endName = fieldName(data?.endField ?? integrations?.jira.endField ?? DUE) ?? 'Due date';
  const startName = fieldName(data?.startField ?? integrations?.jira.startField ?? null);

  const items = data?.items ?? [];
  const open = items.filter((i) => i.state !== 'done' && i.state !== 'missing');
  const differs = open.filter((i) => (i.endDiffDays ?? 0) !== 0 || (i.startDiffDays ?? 0) !== 0);
  const late = open.filter((i) => i.planLateDays != null || i.jiraLateDays != null);
  const ok = items.filter((i) => i.state === 'ok');
  const noDate = items.filter((i) => i.state === 'noDate');
  const missing = items.filter((i) => i.state === 'missing');
  const done = items.filter((i) => i.state === 'done');
  const only = data?.onlyInJira ?? [];
  const stale = data && fetchedVersion != null && fetchedVersion !== version;

  const tile = (label: string, n: number, help: string, bad: Status, sub: string) => (
    <Tile label={label} help={help} value={String(n)} status={n === 0 ? 'good' : bad} statusText={n === 0 ? 'None' : bad === 'critical' ? 'Act' : 'Review'} sub={sub} />
  );

  return (
    <div className="tracking jira-view scroll">
      <p className="muted small team-intro">
        Compares the plan's dates with its tickets' in Jira. A task is linked to its ticket by the key at the start of its name
        («WEB-123 …»). Read only: it changes no date of the plan and nothing in Jira. What does not match is listed below, apart.
      </p>

      <section className="tracking-card jira-controls" aria-label="Jira query">
        <div className="jira-controls-row">
          <label className="grow" title="Optional. Your roadmap's JQL query (for example, the board's filter or «project = WEB AND fixVersion = 2.0»). Tickets it returns that are not in the plan are listed apart.">
            Jira roadmap <span className="muted">(JQL, optional)</span>
            <input
              value={jql}
              onChange={(e) => setJql(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !loading) query();
              }}
              placeholder="filter = 12345  ·  project = WEB AND issuetype = Story"
              spellCheck={false}
            />
          </label>
          <button className="btn primary" onClick={() => query()} disabled={loading || (withKey === 0 && !jql.trim())}>
            <Icon name="refresh" /> {loading ? 'Asking Jira…' : 'Ask Jira'}
          </button>
          <button
            className="btn"
            onClick={() => onImportEpic()}
            title="Brings an epic with its issues in as tasks of the plan, for example inside a roadmap placeholder. It shows a preview and changes nothing until you confirm."
          >
            <Icon name="download" /> Import epic…
          </button>
        </div>
        <div className="jira-controls-row">
          <label title="Which ticket date is compared with the task's finish in the plan. In Jira roadmaps it is usually «Target end».">
            Finish date in Jira
            <select
              value={integrations?.jira.endField ?? DUE}
              onChange={(e) => setDateFields(integrations?.jira.startField ?? null, e.target.value)}
              disabled={loading}
            >
              <option value={DUE}>Due date</option>
              {(fields ?? []).filter((f) => f.id !== DUE).map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </label>
          <label title="Optional: which ticket date is compared with the task's start (e.g. «Target start»).">
            Start date in Jira
            <select
              value={integrations?.jira.startField ?? ''}
              onChange={(e) => setDateFields(e.target.value || null, integrations?.jira.endField ?? DUE)}
              disabled={loading}
            >
              <option value="">Do not compare the start</option>
              {(fields ?? []).filter((f) => f.id !== DUE).map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </label>
          <p className="muted small jira-status" role="status" aria-live="polite">
            {loading
              ? 'Consultando Jira…'
              : fetchedAt
                ? `Asked at ${new Date(fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${items.length} ${items.length === 1 ? 'task with a ticket' : 'tasks with a ticket'}`
                : withKey === 0
                  ? 'No task starts with a Jira key: type the roadmap query.'
                  : `${withKey} ${withKey === 1 ? 'task with a key' : 'tasks with a key'} in the plan`}
            {fieldsError && ` · The list of date fields could not be read (${fieldsError}).`}
          </p>
        </div>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        {stale && <p className="muted small">The plan changed since the query: ask again to compare with its current dates.</p>}
      </section>

      {epics.length > 0 && (
        <EpicsCard epics={epics} checks={epicChecks} checking={checkingEpics} onOpen={onOpenTask} onReview={onImportEpic} />
      )}

      {data && (
        <>
          <section className="tiles" aria-label="Summary against Jira">
            {tile('Different dates', differs.length, `The plan's date is not the ticket's (${endName}${startName ? ` or ${startName}` : ''}).`, 'warning', 'plan ≠ Jira')}
            {tile('Past due', late.length, "Not done, and the plan's or Jira's date has passed.", 'critical', 'date passed')}
            <Tile label="On track" help="Same dates in the plan and in Jira, and not due yet." value={String(ok.length)} sub={`of ${items.length} with a ticket`} />
            <Tile label="Only in Jira" help="Roadmap tickets that are not in the plan." value={String(only.length)} sub={jql.trim() ? 'from the roadmap' : 'type the roadmap query'} />
          </section>

          <div className="risk-list jira-lists">
            {differs.length > 0 && (
              <DateCard
                level="warning"
                title="Different date in Jira"
                help={`The plan keeps its date: the ticket's is only shown here (${endName}${startName ? `; start: ${startName}` : ''}). Calendar days; + means Jira is later.`}
                items={differs}
                onOpen={onOpenTask}
                columns={['Plan', 'Jira', 'Difference']}
                cells={(i) => [
                  <>{startName && i.startDiffDays ? <span className="block">Start {formatDate(i.planStart)}</span> : null}Finish {formatDate(i.planFinish)}</>,
                  <>{startName && i.startDiffDays ? <span className="block">{formatDate(i.jiraStart)}</span> : null}{i.jiraEnd ? formatDate(i.jiraEnd) : '—'}</>,
                  <>
                    {startName && i.startDiffDays ? <span className="block"><Diff days={i.startDiffDays} /></span> : null}
                    {i.endDiffDays ? <Diff days={i.endDiffDays} /> : <span className="muted">same finish</span>}
                  </>,
                ]}
              />
            )}
            {late.length > 0 && (
              <DateCard
                level="critical"
                title="Past due"
                help={`Not done (neither at 100 % in the plan nor in a «Done» category in Jira) and the date has passed: the plan's finish, Jira's date, or both. Today: ${formatDate(data.today)}.`}
                items={late}
                onOpen={onOpenTask}
                columns={['Plan finish', 'Jira', 'Late by']}
                cells={(i) => [
                  formatDate(i.planFinish),
                  i.jiraEnd ? formatDate(i.jiraEnd) : '—',
                  <>
                    {i.planLateDays != null && <span className="block">{days(i.planLateDays)} in the plan</span>}
                    {i.jiraLateDays != null && <span className="block">{days(i.jiraLateDays)} in Jira</span>}
                  </>,
                ]}
              />
            )}
            {only.length > 0 && <OnlyInJira issues={only} endName={endName} onImport={onImport} />}
            {noDate.length > 0 && (
              <DateCard
                level="info"
                title={`No «${endName}» in Jira`}
                help="The ticket does not have the date the plan is compared with. Choose another one above or fill it in Jira."
                items={noDate}
                onOpen={onOpenTask}
                columns={['Plan finish']}
                cells={(i) => [formatDate(i.planFinish)]}
              />
            )}
            {missing.length > 0 && (
              <DateCard
                level="info"
                title="Not found in Jira"
                help="The key does not exist, it moved to another project, or your user cannot see it."
                items={missing}
                onOpen={onOpenTask}
                columns={['Plan finish']}
                cells={(i) => [formatDate(i.planFinish)]}
              />
            )}
          </div>

          {(ok.length > 0 || done.length > 0) && (
            <section className="tracking-card">
              <header className="card-head">
                <h3>No differences</h3>
              </header>
              <ul className="risk-passed">
                <li>
                  <Icon name="check" size={14} /> {ok.length} {ok.length === 1 ? 'task with the same dates' : 'tasks with the same dates'} in the plan and in Jira
                </li>
                <li className="muted">
                  <Icon name="minus" size={14} /> {done.length} done: not compared
                </li>
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** a key at the start of a task name, after the issue type if any («[Bug] WEB-12 · …», D-56), as the backend reads it (JiraSync.keyOf) */
export const JIRA_KEY = /^\s*(?:\[[^[\]]{1,40}\]\s*)?[\s[(]*[A-Z][A-Z0-9_]*-\d+(?![A-Za-z0-9])/;

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

function Diff({ days: d }: { days: number }) {
  const later = d > 0;
  return (
    <span
      className={`status-chip ${later ? 'warning' : 'info'}`}
      title={later ? `Jira is ${days(d)} after the plan` : `Jira is ${days(-d)} before the plan`}
    >
      <Icon name={later ? 'arrowUp' : 'arrowDown'} size={12} /> {later ? '+' : '−'}
      {Math.abs(d)} d
    </span>
  );
}

function DateCard(props: {
  level: 'critical' | 'warning' | 'info';
  title: string;
  help: string;
  items: JiraDateItem[];
  columns: string[];
  cells: (i: JiraDateItem) => ReactNode[];
  onOpen: (uid: number) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? props.items : props.items.slice(0, 8);
  return (
    <section className={`tracking-card risk-card ${props.level}`}>
      <header className="card-head">
        <h3>
          {props.title} <span className="badge muted-badge">{props.items.length}</span>
        </h3>
      </header>
      <p className="muted small">{props.help}</p>
      <div className="jira-table-wrap">
        <table className="data-table jira-dates">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Status in Jira</th>
              {props.columns.map((c) => (
                <th key={c} scope="col">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={`${i.taskUid}-${i.key}`}>
                <td className="jira-task">
                  <Ticket issue={i.issue} keyText={i.key} />
                  <button className="link-btn" onClick={() => props.onOpen(i.taskUid)} title="Open this task in the Project view">
                    {i.taskName.replace(JIRA_KEY, '').replace(/^[\s\]).:·|–—-]+/, '').trim() || i.taskName.trim()}
                  </button>
                </td>
                <td className="nowrap">{i.issue?.status ?? <span className="muted">—</span>}</td>
                {props.cells(i).map((c, n) => (
                  <td key={n} className="nowrap">{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.items.length > 8 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${props.items.length}`}
        </button>
      )}
    </section>
  );
}

function Ticket({ issue, keyText }: { issue: JiraIssue | null; keyText: string }) {
  if (!issue?.url) return <span className="jira-key">{keyText}</span>;
  return (
    <a className="jira-key" href={issue.url} target="_blank" rel="noreferrer" title={`Open ${keyText} in Jira`}>
      {keyText} <Icon name="external" size={12} />
    </a>
  );
}

function OnlyInJira({ issues, endName, onImport }: { issues: JiraIssue[]; endName: string; onImport: (jql: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? issues : issues.slice(0, 8);
  return (
    <section className="tracking-card risk-card info">
      <header className="card-head">
        <h3>
          Only in the Jira roadmap <span className="badge muted-badge">{issues.length}</span>
        </h3>
        <button
          className="btn"
          onClick={() => onImport(`key in (${issues.map((i) => i.key).join(', ')})`)}
          title="Opens «Import from Jira» with these tickets, with a preview before changing anything."
        >
          <Icon name="download" /> Import into the plan…
        </button>
      </header>
      <p className="muted small">They are in the roadmap query but no task of the plan starts with their key.</p>
      <div className="jira-table-wrap">
        <table className="data-table jira-dates">
          <thead>
            <tr>
              <th scope="col">Ticket</th>
              <th scope="col">Status</th>
              <th scope="col">{endName}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.key}>
                <td className="jira-task">
                  <Ticket issue={i} keyText={i.key} />
                  <span>{i.summary}</span>
                </td>
                <td className="nowrap">{i.status ?? '—'}</td>
                <td className="nowrap">{i.endDate ? formatDate(i.endDate) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {issues.length > 8 && (
        <button className="btn ghost" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${issues.length}`}
        </button>
      )}
    </section>
  );
}

/**
 * The plan's epics (phases named with an epic's key) and what changed in Jira since they were
 * imported: new issues, issues closed, other changes and issues no longer in the epic (D-44).
 * Reviewing one opens Importar de Jira on it, with a preview; nothing changes before that.
 */
function EpicsCard(props: {
  epics: { task: Task; key: string }[];
  checks: Record<string, EpicCheck> | null;
  checking: boolean;
  onOpen: (uid: number) => void;
  onReview: (key: string) => void;
}) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const text = (c: EpicCheck | undefined) => {
    if (!c) return props.checking ? 'Checking…' : 'Not checked: press «Ask Jira»';
    if (c.error) return c.error;
    const parts = [
      c.added && plural(c.added, 'new', 'new'),
      c.closed && plural(c.closed, 'closed', 'closed'),
      c.changed && plural(c.changed, 'with other changes', 'with other changes'),
      c.gone && plural(c.gone, 'no longer in the epic', 'no longer in the epic'),
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Up to date with Jira';
  };
  const pending = (c: EpicCheck | undefined) => !!c && !c.error && c.added + c.closed + c.changed + c.gone > 0;
  return (
    <section className="tracking-card risk-card info jira-epics">
      <header className="card-head">
        <h3>
          The plan's epics <span className="badge muted-badge">{props.epics.length}</span>
        </h3>
      </header>
      <p className="muted small">
        Phases with an epic's key. Asking Jira checks what changed in each one since it was imported. Nothing changes in the plan until you
        review and apply it.
      </p>
      <ul className="jira-epic-list">
        {props.epics.map(({ task, key }) => {
          const c = props.checks?.[key];
          return (
            <li key={task.uid}>
              <button className="link-btn" onClick={() => props.onOpen(task.uid)} title="See the phase in the plan">
                {task.id}
              </button>
              <span className="ellipsis grow" title={task.name}>
                {task.name}
              </span>
              <span className={`small nowrap ${c?.error ? 'form-error' : pending(c) ? 'epic-pending' : 'muted'}`}>{text(c)}</span>
              <button
                className={`btn${pending(c) ? ' primary' : ''}`}
                onClick={() => props.onReview(key)}
                title="Opens the epic with a preview: new, changed, closed and gone. You choose what to apply; one Ctrl+Z undoes it."
              >
                Bring changes…
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
