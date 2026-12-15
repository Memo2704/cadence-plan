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
  /** opens Importar de Jira with this query */
  onImport: (jql: string) => void;
  /** opens Importar de Jira on its epic tab, looking up this epic if given */
  onImportEpic: (key?: string) => void;
}

/** last answer per plan, so going to another section and back does not ask Jira again */
const cache = new Map<string, { data: JiraDates; at: number; version: number; jql: string }>();
const DUE = 'duedate';

const roadmapKey = (name: string) => `cadence.jira.roadmap.${name}`;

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
  const closed = updates.filter((i) => i.changes.some((c) => c.startsWith('cerrada en Jira'))).length;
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
  /** phases named with a Jira key: the plan's epics (D-42) */
  const epics = useMemo(
    () => snapshot.tasks.filter((t) => t.summary && JIRA_KEY.test(t.name)).map((t) => ({ task: t, key: t.name.match(/[A-Z][A-Z0-9_]*-\d+/)![0] })),
    [snapshot.tasks],
  );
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
        <h2>Fechas de Jira</h2>
        <p className="muted">
          Conecta Jira para comparar las fechas del plan con las de sus tickets. Solo se lee de Jira: no cambia nada allí ni en las fechas del plan.
        </p>
        <button className="btn primary" onClick={onSettings}>
          <Icon name="sliders" /> Configurar Jira
        </button>
      </div>
    );
  }

  const fieldName = (id: string | null) => {
    if (!id) return null;
    if (id === DUE) return 'Fecha de vencimiento';
    return fields?.find((f) => f.id === id)?.name ?? id;
  };
  const endName = fieldName(data?.endField ?? integrations?.jira.endField ?? DUE) ?? 'Fecha de vencimiento';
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
    <Tile label={label} help={help} value={String(n)} status={n === 0 ? 'good' : bad} statusText={n === 0 ? 'Ninguna' : bad === 'critical' ? 'Atender' : 'Revisar'} sub={sub} />
  );

  return (
    <div className="tracking jira-view scroll">
      <p className="muted small team-intro">
        Compara las fechas del plan con las de sus tickets en Jira. Una tarea se vincula a su ticket por la clave al principio del nombre
        («WEB-123 …»). Solo lee: no cambia ninguna fecha del plan ni nada en Jira. Lo que no coincide aparece abajo, aparte.
      </p>

      <section className="tracking-card jira-controls" aria-label="Consulta a Jira">
        <div className="jira-controls-row">
          <label className="grow" title="Opcional. La consulta JQL de tu roadmap (por ejemplo, el filtro del tablero o «project = WEB AND fixVersion = 2.0»). Los tickets que salgan y no estén en el plan se listan aparte.">
            Roadmap en Jira <span className="muted">(JQL, opcional)</span>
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
            <Icon name="refresh" /> {loading ? 'Consultando…' : 'Consultar Jira'}
          </button>
          <button
            className="btn"
            onClick={() => onImportEpic()}
            title="Trae una épica con sus incidencias como tareas del plan, por ejemplo dentro de un placeholder del roadmap. Muestra una vista previa y no cambia nada hasta que confirmes."
          >
            <Icon name="download" /> Importar épica…
          </button>
        </div>
        <div className="jira-controls-row">
          <label title="Qué fecha del ticket se compara con el fin de la tarea en el plan. En los roadmaps de Jira suele ser «Target end».">
            Fecha de fin en Jira
            <select
              value={integrations?.jira.endField ?? DUE}
              onChange={(e) => setDateFields(integrations?.jira.startField ?? null, e.target.value)}
              disabled={loading}
            >
              <option value={DUE}>Fecha de vencimiento</option>
              {(fields ?? []).filter((f) => f.id !== DUE).map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </label>
          <label title="Opcional: qué fecha del ticket se compara con el inicio de la tarea (p. ej. «Target start»).">
            Fecha de inicio en Jira
            <select
              value={integrations?.jira.startField ?? ''}
              onChange={(e) => setDateFields(e.target.value || null, integrations?.jira.endField ?? DUE)}
              disabled={loading}
            >
              <option value="">No comparar el inicio</option>
              {(fields ?? []).filter((f) => f.id !== DUE).map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </label>
          <p className="muted small jira-status" role="status" aria-live="polite">
            {loading
              ? 'Consultando Jira…'
              : fetchedAt
                ? `Consultado a las ${new Date(fetchedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })} · ${items.length} ${items.length === 1 ? 'tarea con ticket' : 'tareas con ticket'}`
                : withKey === 0
                  ? 'Ninguna tarea empieza con una clave de Jira: escribe la consulta del roadmap.'
                  : `${withKey} ${withKey === 1 ? 'tarea con clave' : 'tareas con clave'} en el plan`}
            {fieldsError && ` · No se pudo leer la lista de campos de fecha (${fieldsError}).`}
          </p>
        </div>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        {stale && <p className="muted small">El plan cambió desde la consulta: vuelve a consultar para comparar con sus fechas de ahora.</p>}
      </section>

      {epics.length > 0 && (
        <EpicsCard epics={epics} checks={epicChecks} checking={checkingEpics} onOpen={onOpenTask} onReview={onImportEpic} />
      )}

      {data && (
        <>
          <section className="tiles" aria-label="Resumen frente a Jira">
            {tile('Fechas distintas', differs.length, `La fecha del plan no es la del ticket (${endName}${startName ? ` o ${startName}` : ''}).`, 'warning', 'plan ≠ Jira')}
            {tile('Pasaron días', late.length, 'Sin terminar y con la fecha del plan o la de Jira ya pasada.', 'critical', 'fecha vencida')}
            <Tile label="Al día" help="Mismas fechas en el plan y en Jira, y todavía no vencen." value={String(ok.length)} sub={`de ${items.length} con ticket`} />
            <Tile label="Solo en Jira" help="Tickets del roadmap que no están en el plan." value={String(only.length)} sub={jql.trim() ? 'del roadmap' : 'escribe la consulta del roadmap'} />
          </section>

          <div className="risk-list jira-lists">
            {differs.length > 0 && (
              <DateCard
                level="warning"
                title="Fecha distinta en Jira"
                help={`El plan conserva su fecha: aquí solo se muestra la del ticket (${endName}${startName ? `; inicio: ${startName}` : ''}). Días de calendario; + quiere decir que Jira es más tarde.`}
                items={differs}
                onOpen={onOpenTask}
                columns={['Plan', 'Jira', 'Diferencia']}
                cells={(i) => [
                  <>{startName && i.startDiffDays ? <span className="block">Inicio {formatDate(i.planStart)}</span> : null}Fin {formatDate(i.planFinish)}</>,
                  <>{startName && i.startDiffDays ? <span className="block">{formatDate(i.jiraStart)}</span> : null}{i.jiraEnd ? formatDate(i.jiraEnd) : '—'}</>,
                  <>
                    {startName && i.startDiffDays ? <span className="block"><Diff days={i.startDiffDays} /></span> : null}
                    {i.endDiffDays ? <Diff days={i.endDiffDays} /> : <span className="muted">fin igual</span>}
                  </>,
                ]}
              />
            )}
            {late.length > 0 && (
              <DateCard
                level="critical"
                title="Pasaron días"
                help={`Sin terminar (ni al 100 % en el plan ni en una categoría «Hecho» en Jira) y con la fecha ya pasada: el fin del plan, la fecha de Jira, o las dos. Hoy: ${formatDate(data.today)}.`}
                items={late}
                onOpen={onOpenTask}
                columns={['Fin del plan', 'Jira', 'Atraso']}
                cells={(i) => [
                  formatDate(i.planFinish),
                  i.jiraEnd ? formatDate(i.jiraEnd) : '—',
                  <>
                    {i.planLateDays != null && <span className="block">{days(i.planLateDays)} en el plan</span>}
                    {i.jiraLateDays != null && <span className="block">{days(i.jiraLateDays)} en Jira</span>}
                  </>,
                ]}
              />
            )}
            {only.length > 0 && <OnlyInJira issues={only} endName={endName} onImport={onImport} />}
            {noDate.length > 0 && (
              <DateCard
                level="info"
                title={`Sin «${endName}» en Jira`}
                help="El ticket no tiene la fecha con la que se compara el plan. Elige otra arriba o complétala en Jira."
                items={noDate}
                onOpen={onOpenTask}
                columns={['Fin del plan']}
                cells={(i) => [formatDate(i.planFinish)]}
              />
            )}
            {missing.length > 0 && (
              <DateCard
                level="info"
                title="No encontradas en Jira"
                help="La clave no existe, se movió a otro proyecto o tu usuario no puede verla."
                items={missing}
                onOpen={onOpenTask}
                columns={['Fin del plan']}
                cells={(i) => [formatDate(i.planFinish)]}
              />
            )}
          </div>

          {(ok.length > 0 || done.length > 0) && (
            <section className="tracking-card">
              <header className="card-head">
                <h3>Sin diferencias</h3>
              </header>
              <ul className="risk-passed">
                <li>
                  <Icon name="check" size={14} /> {ok.length} {ok.length === 1 ? 'tarea con las mismas fechas' : 'tareas con las mismas fechas'} en el plan y en Jira
                </li>
                <li className="muted">
                  <Icon name="minus" size={14} /> {done.length} {done.length === 1 ? 'terminada' : 'terminadas'}: no se comparan
                </li>
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** a key at the start of a task name, as the backend reads it (JiraSync.keyOf) */
export const JIRA_KEY = /^[\s[(]*[A-Z][A-Z0-9_]*-\d+(?![A-Za-z0-9])/;

const days = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;

function Diff({ days: d }: { days: number }) {
  const later = d > 0;
  return (
    <span
      className={`status-chip ${later ? 'warning' : 'info'}`}
      title={later ? `Jira está ${days(d)} después que el plan` : `Jira está ${days(-d)} antes que el plan`}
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
              <th scope="col">Tarea</th>
              <th scope="col">Estado en Jira</th>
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
                  <button className="link-btn" onClick={() => props.onOpen(i.taskUid)} title="Abrir esta tarea en la vista Proyecto">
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
          {all ? 'Ver menos' : `Ver las ${props.items.length}`}
        </button>
      )}
    </section>
  );
}

function Ticket({ issue, keyText }: { issue: JiraIssue | null; keyText: string }) {
  if (!issue?.url) return <span className="jira-key">{keyText}</span>;
  return (
    <a className="jira-key" href={issue.url} target="_blank" rel="noreferrer" title={`Abrir ${keyText} en Jira`}>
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
          Solo en el roadmap de Jira <span className="badge muted-badge">{issues.length}</span>
        </h3>
        <button
          className="btn"
          onClick={() => onImport(`key in (${issues.map((i) => i.key).join(', ')})`)}
          title="Abre «Importar de Jira» con estos tickets, con vista previa antes de cambiar nada."
        >
          <Icon name="download" /> Importar al plan…
        </button>
      </header>
      <p className="muted small">Están en la consulta del roadmap pero ninguna tarea del plan empieza con su clave.</p>
      <div className="jira-table-wrap">
        <table className="data-table jira-dates">
          <thead>
            <tr>
              <th scope="col">Ticket</th>
              <th scope="col">Estado</th>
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
          {all ? 'Ver menos' : `Ver los ${issues.length}`}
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
    if (!c) return props.checking ? 'Revisando…' : 'Sin revisar: pulsa «Consultar Jira»';
    if (c.error) return c.error;
    const parts = [
      c.added && plural(c.added, 'nueva', 'nuevas'),
      c.closed && plural(c.closed, 'cerrada', 'cerradas'),
      c.changed && plural(c.changed, 'con otros cambios', 'con otros cambios'),
      c.gone && plural(c.gone, 'ya no está en la épica', 'ya no están en la épica'),
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Al día con Jira';
  };
  const pending = (c: EpicCheck | undefined) => !!c && !c.error && c.added + c.closed + c.changed + c.gone > 0;
  return (
    <section className="tracking-card risk-card info jira-epics">
      <header className="card-head">
        <h3>
          Épicas del plan <span className="badge muted-badge">{props.epics.length}</span>
        </h3>
      </header>
      <p className="muted small">
        Fases con la clave de una épica. Al consultar Jira se revisa qué cambió en cada una desde que se importó. Nada cambia en el plan hasta que lo
        revisas y lo aplicas.
      </p>
      <ul className="jira-epic-list">
        {props.epics.map(({ task, key }) => {
          const c = props.checks?.[key];
          return (
            <li key={task.uid}>
              <button className="link-btn" onClick={() => props.onOpen(task.uid)} title="Ver la fase en el plan">
                {task.id}
              </button>
              <span className="ellipsis grow" title={task.name}>
                {task.name}
              </span>
              <span className={`small nowrap ${c?.error ? 'form-error' : pending(c) ? 'epic-pending' : 'muted'}`}>{text(c)}</span>
              <button
                className={`btn${pending(c) ? ' primary' : ''}`}
                onClick={() => props.onReview(key)}
                title="Abre la épica con una vista previa: nuevas, cambios, cerradas y las que ya no están. Eliges qué aplicar; se deshace con un Ctrl+Z."
              >
                Traer cambios…
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
