import { useEffect, useMemo, useState } from 'react';
import { api, type AiModel, type AiProvider, type IntegrationSettings, type JiraEpic, type JiraImportBody, type JiraIssue, type JiraPreviewItem, type JiraProgressItem, type Snapshot } from '../api';
import { Actions, Modal } from './Dialogs';
import { DAY, formatDate, toInputDate } from '../time';

type Run = (job: () => Promise<unknown>) => Promise<boolean>;

const COPILOT_URL = 'https://api.githubcopilot.com';
const COPILOT_INTEGRATION_ID = 'copilot-developer-cli';

/**
 * Connections to company services. Tokens are typed here once and stored by the backend in
 * the user's home folder; the browser never gets them back (only "hay un token guardado").
 */
export function SettingsDialog(props: { run: Run; onSaved: (s: IntegrationSettings) => void; onCancel: () => void }) {
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [jiraUrl, setJiraUrl] = useState('');
  const [jiraToken, setJiraToken] = useState('');
  const [jiraUser, setJiraUser] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiUrl, setAiUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiToken, setAiToken] = useState('');
  const [aiResult, setAiResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [integrationId, setIntegrationId] = useState('');
  const [models, setModels] = useState<AiModel[] | null>(null);
  const { run } = props;

  useEffect(() => {
    run(async () => {
      const s = await api.settings();
      setSettings(s);
      setJiraUrl(s.jira.baseUrl ?? '');
      setJiraUser(s.jira.user ?? '');
      setAiUrl(s.ai.baseUrl ?? '');
      setAiModel(s.ai.model ?? '');
      setProvider(s.ai.provider ?? 'openai');
      setIntegrationId(s.ai.integrationId ?? '');
    });
  }, [run]);

  const saveJira = async () => {
    const s = await api.saveJira(jiraUrl.trim(), jiraToken ? jiraToken : undefined, jiraUser.trim());
    setJiraToken('');
    setSettings(s);
    props.onSaved(s);
    return s;
  };

  const testJira = () => {
    setResult(null);
    run(async () => {
      try {
        await saveJira();
        const me = await api.jiraTest();
        setResult({ ok: true, text: `Conectado como ${me.user}` });
      } catch (e) {
        setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    });
  };

  const saveAi = async () => {
    const s = await api.saveAi({ baseUrl: aiUrl.trim(), model: aiModel.trim(), provider, integrationId: integrationId.trim() }, aiToken ? aiToken : undefined);
    setAiToken('');
    setSettings(s);
    props.onSaved(s);
    return s;
  };

  const testAi = () => {
    setAiResult(null);
    run(async () => {
      try {
        await saveAi();
        const r = await api.aiTest();
        setAiResult({ ok: true, text: r.reply });
      } catch (e) {
        setAiResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    });
  };

  const listModels = () => {
    setAiResult(null);
    run(async () => {
      try {
        await saveAi();
        const found = await api.aiModels();
        setModels(found);
        if (found.length === 0) setAiResult({ ok: false, text: 'El servicio no devolvió modelos de chat.' });
        else if (!found.some((m) => m.id === aiModel.trim())) setAiModel(found.find((m) => m.tools !== false)?.id ?? found[0].id);
      } catch (e) {
        setAiResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    });
  };

  const changeProvider = (p: AiProvider) => {
    setProvider(p);
    setModels(null);
    setAiResult(null);
    const url = aiUrl.trim();
    if (p === 'copilot' && !/githubcopilot\.com|ghe\.com/i.test(url)) setAiUrl(COPILOT_URL);
    if (p === 'openai' && url === COPILOT_URL) setAiUrl('');
  };

  const cloud = /\.atlassian\.net|\.jira\.com/i.test(jiraUrl);

  if (!settings) return null;
  return (
    <Modal title="Ajustes de integraciones" wide onCancel={props.onCancel} onSubmit={() => run(async () => { await saveJira(); await saveAi(); props.onCancel(); })}>
      <p className="muted small">
        Opcionales y apagadas mientras no las configures. Los tokens se guardan en <code>{settings.file}</code>, fuera del proyecto y del
        repositorio, y el navegador nunca los recibe de vuelta.
      </p>
      <fieldset className="settings-group">
        <legend>Jira · solo lectura</legend>
        <label title="La dirección con la que abres Jira en el navegador, sin la parte de /browse/… Si Jira está en una subcarpeta (https://empresa.com/jira), inclúyela.">
          Dirección de Jira
          <input value={jiraUrl} onChange={(e) => setJiraUrl(e.target.value)} placeholder="https://jira.empresa.com o https://empresa.atlassian.net" inputMode="url" />
        </label>
        <label title="Vacío: se usa un token de acceso personal (Jira Data Center / Server). Con un usuario, se entra con usuario y contraseña (o token): en Jira Cloud es tu correo con un token de API.">
          Usuario o correo <span className="muted">(opcional)</span>
          <input
            value={jiraUser}
            onChange={(e) => setJiraUser(e.target.value)}
            autoComplete="off"
            placeholder={cloud ? 'Tu correo de Atlassian (obligatorio en Jira Cloud)' : 'Vacío si usas un token de acceso personal'}
          />
        </label>
        <label>
          {cloud ? 'Token de API' : jiraUser.trim() ? 'Contraseña o token' : 'Token de acceso personal'}
          <input
            type="password"
            autoComplete="off"
            value={jiraToken}
            onChange={(e) => setJiraToken(e.target.value)}
            placeholder={
              settings.jira.hasToken
                ? 'Hay uno guardado; escribe otro para reemplazarlo'
                : cloud
                  ? 'id.atlassian.com → Seguridad → Tokens de API'
                  : 'Perfil de Jira → Tokens de acceso personal'
            }
          />
        </label>
        <p className="muted small">
          {cloud
            ? 'Jira Cloud: tu correo como usuario y un token de API como contraseña. La contraseña de tu cuenta no sirve.'
            : 'Jira Data Center / Server: deja el usuario vacío y pega un token de acceso personal. Si tu empresa no los tiene habilitados, escribe tu usuario y tu contraseña.'}
        </p>
        <div className="settings-actions">
          <button type="button" className="btn" onClick={testJira} disabled={!jiraUrl.trim() || (!jiraToken && !settings.jira.hasToken)}>
            Probar conexión
          </button>
          {settings.jira.hasToken && (
            <button
              type="button"
              className="btn danger"
              onClick={() => run(async () => {
                const s = await api.saveJira(jiraUrl.trim(), '');
                setSettings(s);
                props.onSaved(s);
                setResult(null);
              })}
            >
              Quitar token
            </button>
          )}
          {result && <span className={`pill ${result.ok ? 'good' : 'bad'}`}>{result.text}</span>}
        </div>
        <p className="muted small">Cadence Plan solo consulta Jira (peticiones GET): nunca crea ni modifica incidencias.</p>
      </fieldset>
      <fieldset className="settings-group">
        <legend>Asistente de planificación</legend>
        <label title="A qué servicio de modelos se conecta el asistente.">
          Proveedor
          <select value={provider} onChange={(e) => changeProvider(e.target.value as AiProvider)}>
            <option value="openai">Compatible con OpenAI (Azure OpenAI, OpenAI, Ollama…)</option>
            <option value="copilot">GitHub Copilot (con tu licencia)</option>
          </select>
        </label>
        {provider === 'copilot' ? (
          <details className="help-details">
            <summary>Cómo conectar con GitHub Copilot</summary>
            <ul className="small">
              <li>
                <strong>Token:</strong> uno de GitHub de una cuenta con licencia de Copilot. Lo más directo, si tienes GitHub CLI: en una terminal,{' '}
                <code>gh auth token</code> (empieza por <code>gho_</code>). Los tokens personales clásicos (<code>ghp_</code>) no funcionan.
              </li>
              <li>
                <strong>Dirección:</strong> <code>{COPILOT_URL}</code>. Si tu plan lo pide, la de Copilot Business (<code>https://api.business.githubcopilot.com</code>)
                o Enterprise (<code>https://api.enterprise.githubcopilot.com</code>); si tu empresa usa GHE.com, <code>https://copilot-api.SUBDOMINIO.ghe.com</code>.
              </li>
              <li>
                <strong>Modelo:</strong> pulsa «Ver modelos» para elegir entre los que permiten tu licencia y tu organización. El asistente necesita uno que use
                herramientas.
              </li>
              <li>
                Es la API que usan herramientas como n8n, LiteLLM o Docker, pero GitHub no la publica para otras apps: puede cambiar sin aviso. Cada mensaje
                cuenta para tu cuota de Copilot. Usa una cuenta y un uso que tu empresa permita.
              </li>
            </ul>
          </details>
        ) : (
          <details className="help-details">
            <summary>¿Qué servicio puedo usar?</summary>
            <ul className="small">
              <li>
                Cualquiera con la API de OpenAI (<code>/chat/completions</code>) y llamadas a herramientas: el Azure OpenAI o Azure AI Foundry de tu empresa
                (<code>https://RECURSO.openai.azure.com/openai/v1</code>, con su clave), OpenAI (<code>https://api.openai.com/v1</code>) o un modelo local con
                Ollama (<code>http://localhost:11434/v1</code>; el token puede ser cualquier texto).
              </li>
              <li>Para usar tu licencia de GitHub Copilot, elige ese proveedor arriba.</li>
            </ul>
          </details>
        )}
        <label
          title={
            provider === 'copilot'
              ? 'La API de Copilot. Cambia solo si tu plan (Business / Enterprise) o tu empresa (GHE.com) usan otra.'
              : 'Dirección de una API compatible con OpenAI, hasta la versión (…/v1). Se le añade /chat/completions.'
          }
        >
          Dirección base
          <input
            value={aiUrl}
            onChange={(e) => setAiUrl(e.target.value)}
            placeholder={provider === 'copilot' ? COPILOT_URL : 'https://…/v1 (se añade /chat/completions)'}
            inputMode="url"
          />
        </label>
        <div className="settings-row">
          <label>
            Token
            <input
              type="password"
              autoComplete="off"
              value={aiToken}
              onChange={(e) => setAiToken(e.target.value)}
              placeholder={
                settings.ai.hasToken
                  ? 'Hay un token guardado; escribe otro para reemplazarlo'
                  : provider === 'copilot'
                    ? 'Token de GitHub (p. ej. el de «gh auth token»)'
                    : 'Clave de API o token del servicio'
              }
            />
          </label>
          <label>
            Modelo
            {models && models.length > 0 ? (
              <select value={aiModel} onChange={(e) => setAiModel(e.target.value)}>
                {!models.some((m) => m.id === aiModel) && aiModel && <option value={aiModel}>{aiModel}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                    {m.tools === false ? ' · sin herramientas' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="p. ej. gpt-4.1, o «Ver modelos»" spellCheck={false} />
            )}
          </label>
        </div>
        {provider === 'copilot' && (
          <details className="help-details">
            <summary>Avanzado</summary>
            <label title="Cabecera que la API de Copilot exige para identificar la integración. Cámbiala solo si tu token es rechazado y tu empresa usa otra.">
              Copilot-Integration-Id
              <input value={integrationId} onChange={(e) => setIntegrationId(e.target.value)} placeholder={`${COPILOT_INTEGRATION_ID} (por defecto)`} spellCheck={false} />
            </label>
          </details>
        )}
        <div className="settings-actions">
          <button
            type="button"
            className="btn"
            onClick={testAi}
            disabled={!aiUrl.trim() || !aiModel.trim() || (!aiToken && !settings.ai.hasToken)}
          >
            Probar conexión
          </button>
          <button
            type="button"
            className="btn"
            onClick={listModels}
            disabled={!aiUrl.trim() || (!aiToken && !settings.ai.hasToken)}
            title="Guarda la dirección y el token y pide al servicio la lista de modelos de chat disponibles."
          >
            Ver modelos
          </button>
          {settings.ai.hasToken && (
            <button
              type="button"
              className="btn danger"
              onClick={() => run(async () => {
                const s = await api.saveAi({ baseUrl: aiUrl.trim(), model: aiModel.trim(), provider, integrationId: integrationId.trim() }, '');
                setSettings(s);
                props.onSaved(s);
                setAiResult(null);
              })}
            >
              Quitar token
            </button>
          )}
          {aiResult && <span className={`pill ${aiResult.ok ? 'good' : 'bad'}`}>{aiResult.text}</span>}
        </div>
        <p className="muted small">
          Al usar el asistente se envían al modelo los nombres, fechas, duraciones, dependencias y recursos del plan abierto. Los cambios
          se proponen en una copia y solo llegan al plan si los aplicas.
        </p>
      </fieldset>
      <Actions onCancel={props.onCancel} submit="Guardar" />
    </Modal>
  );
}

const ACTION: Record<JiraPreviewItem['action'], string> = { new: 'Nueva', update: 'Actualiza', same: 'Sin cambios' };

type ImportMode = 'epic' | 'jql';

/** a Jira key at the start of a task name (JiraSync.keyOf) */
const JIRA_KEY = /^[\s[(]*[A-Z][A-Z0-9_]*-[0-9]+(?![A-Za-z0-9])/;

/**
 * Jira → plan: an epic with its issues, or a JQL search; a preview of what each issue would do to
 * the plan, and an import of the checked ones as a single undo step. Issues are matched to tasks by
 * key ("WEB-12 · …"). An epic's issues go inside a phase for the epic (D-42).
 */
export function JiraImportDialog(props: {
  snapshot: Snapshot;
  run: Run;
  onImport: (body: JiraImportBody) => void;
  onCancel: () => void;
  /** a query to start with (from the Jira section: the roadmap tickets not in the plan) */
  initialJql?: string;
  /** which tab opens first; a query given opens the JQL one */
  initialMode?: ImportMode;
  /** an epic to look up as soon as the dialog opens (from the Jira section's list of epics) */
  initialEpic?: string;
}) {
  const [mode, setMode] = useState<ImportMode>(() =>
    props.initialJql ? 'jql' : props.initialMode ?? (localStorage.getItem('cadence.jira.importMode') === 'jql' ? 'jql' : 'epic'),
  );
  const [jql, setJql] = useState(() => props.initialJql ?? localStorage.getItem('cadence.jira.jql') ?? 'project = ABC AND sprint in openSprints() ORDER BY rank');
  const [epicKey, setEpicKey] = useState(() => props.initialEpic ?? localStorage.getItem('cadence.jira.epic') ?? '');
  /** tasks whose issue left the epic, to delete (D-44) */
  const [removing, setRemoving] = useState<Set<number>>(new Set());
  const [epic, setEpic] = useState<JiraEpic | null>(null);
  /** where an epic's issues go: a plan task's uid, or '' for a new phase */
  const [target, setTarget] = useState('');
  const [link, setLink] = useState(true);
  const [keepFinish, setKeepFinish] = useState(true);
  const [startNotBefore, setStartNotBefore] = useState('');
  const [max, setMax] = useState(200);
  const [items, setItems] = useState<JiraPreviewItem[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState('Jira');
  const [createResources, setCreateResources] = useState(true);
  const [searching, setSearching] = useState(false);
  const id = props.snapshot.project.id;
  const tasks = props.snapshot.tasks;
  const targetTask = target ? tasks.find((t) => t.uid === Number(target)) : undefined;
  /** the day new tasks start from: the chosen task's start, or the epic's start date in Jira */
  const startFor = (uid: string, e: JiraEpic) => {
    const t = uid ? tasks.find((x) => x.uid === Number(uid)) : undefined;
    return toInputDate(t ? Math.floor(t.start / DAY) * DAY : e.epic.startDate ?? null);
  };
  const chooseTarget = (uid: string) => {
    setTarget(uid);
    if (epic) setStartNotBefore(startFor(uid, epic));
  };

  const show = (found: JiraPreviewItem[]) => {
    setItems(found);
    setChecked(new Set(found.filter((i) => i.action !== 'same').map((i) => i.issue.key)));
  };
  const searching$ = (load: () => Promise<void>) => {
    setSearching(true);
    props.run(async () => {
      try {
        await load();
      } finally {
        setSearching(false);
      }
    });
  };
  const searchJql = () => {
    localStorage.setItem('cadence.jira.jql', jql);
    searching$(async () => show(await api.jiraSearch(id, jql, max)));
  };
  const searchEpic = (key = epicKey) => {
    localStorage.setItem('cadence.jira.epic', key.trim());
    searching$(async () => {
      const e = await api.jiraEpic(id, key.trim());
      const uid = e.taskUid == null ? '' : String(e.taskUid);
      setEpic(e);
      setTarget(uid);
      setStartNotBefore(startFor(uid, e));
      // started tasks keep their progress unless chosen: removing them is a deliberate choice
      setRemoving(new Set(e.gone.filter((g) => g.percentComplete === 0).map((g) => g.taskUid)));
      show(e.items);
    });
  };
  useEffect(() => {
    if (props.initialEpic) searchEpic(props.initialEpic);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const search = mode === 'epic' ? () => searchEpic() : searchJql;
  const switchTo = (m: ImportMode) => {
    if (m === mode) return;
    localStorage.setItem('cadence.jira.importMode', m);
    setMode(m);
    setItems(null);
    setEpic(null);
    setChecked(new Set());
  };

  const counts = useMemo(() => {
    const c = { new: 0, update: 0, same: 0 };
    items?.forEach((i) => checked.has(i.issue.key) && c[i.action]++);
    return c;
  }, [items, checked]);

  const toggle = (key: string) => {
    const next = new Set(checked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChecked(next);
  };
  const all = items != null && items.length > 0 && items.every((i) => checked.has(i.issue.key));
  const where = !epic
    ? ''
    : !targetTask
      ? `Se crea la fase «${epic.group}» al final del plan y las tareas nuevas van dentro. Luego puedes moverla arrastrando su número de fila.`
      : targetTask.summary
        ? `Las tareas nuevas van dentro de la fase «${targetTask.name}» (fila ${targetTask.id}).`
        : `«${targetTask.name}» (fila ${targetTask.id}) pasa a ser una fase con estas tareas: sus fechas y su trabajo saldrán de ellas` +
          (targetTask.resourceNames ? `, y deja de estar asignada a ${targetTask.resourceNames} para no contar dos veces ese trabajo.` : '.');
  const linkable = !!epic && !!targetTask && !JIRA_KEY.test(targetTask.name);
  /** a placeholder's finish is lost once it is a phase: it can stay as its deadline (D-43) */
  const keepable = !!epic && !!targetTask && !targetTask.summary && targetTask.deadline == null;
  /** the epic is already in the plan as this phase: what left the epic can be taken out (D-44) */
  const gone = epic && epic.matchedBy === 'key' && targetTask?.uid === epic.taskUid ? epic.gone : [];
  const removals = gone.filter((g) => removing.has(g.taskUid));
  const total = checked.size + removals.length;
  const toggleRemove = (uid: number) => {
    const next = new Set(removing);
    if (next.has(uid)) next.delete(uid);
    else next.add(uid);
    setRemoving(next);
  };

  return (
    <Modal
      title="Importar de Jira"
      wide
      onCancel={props.onCancel}
      onSubmit={() => {
        if (!items || total === 0) return search();
        const issues = items.filter((i) => checked.has(i.issue.key)).map((i) => i.issue);
        if (mode === 'epic' && epic)
          props.onImport({
            issues,
            group: targetTask ? null : epic.group,
            groupUid: targetTask ? targetTask.uid : null,
            groupKey: linkable && link ? epic.epic.key : null,
            keepFinish: keepable && keepFinish,
            progress: true,
            removeUids: removals.map((g) => g.taskUid),
            createResources,
            startNotBefore: startNotBefore ? Date.parse(startNotBefore) : null,
          });
        else props.onImport({ issues, group: group.trim(), createResources });
      }}
    >
      <div className="chips jira-modes" role="tablist" aria-label="Qué importar">
        <button type="button" role="tab" aria-selected={mode === 'epic'} className={`chip${mode === 'epic' ? ' active' : ''}`} onClick={() => switchTo('epic')}
          title="Una épica con sus incidencias: quedan agrupadas en una fase del plan.">
          Épica
        </button>
        <button type="button" role="tab" aria-selected={mode === 'jql'} className={`chip${mode === 'jql' ? ' active' : ''}`} onClick={() => switchTo('jql')}
          title="Cualquier búsqueda de Jira escrita en JQL (un sprint, un filtro, una versión…).">
          Consulta JQL
        </button>
      </div>
      <p className="muted small">
        Solo lectura: se consulta Jira y se crean o actualizan tareas en este plan. Cada tarea lleva la clave de su incidencia («WEB-12 · …»),
        así que importar de nuevo actualiza en lugar de duplicar. Todo se deshace con un solo Ctrl+Z.
      </p>
      {mode === 'epic' ? (
        <div className="jira-query">
          <label className="grow" title="La clave de la épica (WEB-120) o su enlace, tal como lo copias del navegador. Se traen las incidencias que contiene.">
            Épica
            <input
              autoFocus
              value={epicKey}
              onChange={(e) => setEpicKey(e.target.value)}
              placeholder="WEB-120  ·  https://jira…/browse/WEB-120"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault(); // Enter searches; importing is always the explicit button
                if (epicKey.trim()) searchEpic();
              }}
            />
          </label>
          <button type="button" className="btn" onClick={() => searchEpic()} disabled={!epicKey.trim() || searching}>
            {searching ? 'Buscando…' : 'Buscar'}
          </button>
        </div>
      ) : (
        <div className="jira-query">
          <label className="grow" title="Consulta en el lenguaje de búsqueda de Jira (JQL), la misma que en su buscador avanzado. Ejemplo: project = WEB AND sprint in openSprints()">
            Consulta JQL
            <input
              autoFocus
              value={jql}
              onChange={(e) => setJql(e.target.value)}
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault(); // Enter searches; importing is always the explicit button
                if (jql.trim()) searchJql();
              }}
            />
          </label>
          <label className="narrow" title="Número máximo de incidencias que se traen (hasta 500).">
            Máximo
            <input type="number" min={1} max={500} value={max} onChange={(e) => setMax(Number(e.target.value) || 200)} />
          </label>
          <button type="button" className="btn" onClick={searchJql} disabled={!jql.trim() || searching}>
            {searching ? 'Buscando…' : 'Buscar'}
          </button>
        </div>
      )}

      {mode === 'epic' && epic && (
        <div className="jira-epic">
          <div className="ellipsis">
            <a href={epic.epic.url} target="_blank" rel="noreferrer noopener">{epic.epic.key}</a> <strong>{epic.epic.summary}</strong>{' '}
            <span className="muted small">{[epic.epic.type, epic.epic.status].filter(Boolean).join(' · ')}</span>
          </div>
          {epic.items.length > 0 && (
            <>
              <label className="jira-target" title="La tarea del plan que representa a la épica (por ejemplo, un placeholder «Checkout»): las incidencias se crean dentro de ella. O una fase nueva al final del plan.">
                Van dentro de
                <select value={target} onChange={(e) => chooseTarget(e.target.value)}>
                  <option value="">Una fase nueva: «{epic.group}»</option>
                  {tasks.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {'\u00a0\u00a0'.repeat(t.level)}{t.id} · {t.name}
                      {String(t.uid) === String(epic.taskUid) ? (epic.matchedBy === 'key' ? '  (tiene la clave de la épica)' : '  (mismo nombre que la épica)') : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">{where}{counts.update + counts.same > 0 ? ' Las que ya están en el plan se actualizan donde están.' : ''}</p>
              {linkable && (
                <label className="check-row" title="Así la sección Jira compara las fechas de la fase con las de la épica, e importar de nuevo la encuentra aunque cambie de nombre.">
                  <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
                  Vincularla a la épica: pasa a llamarse «{epic.epic.key} · {targetTask!.name.trim()}»
                </label>
              )}
              {keepable && (
                <label className="check-row" title="Como fase, su fin saldrá de las tareas de la épica. Con la fecha límite no se pierde la fecha comprometida: el Gantt la marca y Riesgo avisa si la fase termina después. Se puede cambiar o borrar en la columna «Fecha límite» (vistas Seguimiento y Línea base).">
                  <input type="checkbox" checked={keepFinish} onChange={(e) => setKeepFinish(e.target.checked)} />
                  Guardar su fin actual, {formatDate(targetTask!.finish)}, como fecha límite de la fase
                </label>
              )}
            </>
          )}
        </div>
      )}

      {items && (items.length === 0 ? (
        gone.length === 0 && <p className="muted">{mode === 'epic' ? 'La épica no tiene incidencias, o no tienes permiso para verlas.' : 'La consulta no devolvió incidencias.'}</p>
      ) : (
        <div className="jira-results">
          <table className="data-table">
            <thead>
              <tr>
                <th className="num">
                  <input
                    type="checkbox"
                    checked={all}
                    aria-label="Seleccionar todas"
                    onChange={() => setChecked(all ? new Set() : new Set(items.map((i) => i.issue.key)))}
                  />
                </th>
                <th>Incidencia y lo que cambia en el plan</th>
                <th>Responsable</th>
                <th className="right">Estim.</th>
                <th>Plan</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.issue.key} className={checked.has(i.issue.key) ? '' : 'unchecked'}>
                  <td className="num">
                    <input type="checkbox" checked={checked.has(i.issue.key)} onChange={() => toggle(i.issue.key)} aria-label={`Importar ${i.issue.key}`} />
                  </td>
                  <td className="jira-issue">
                    <div className="ellipsis" title={`${i.issue.key} · ${i.issue.summary}${i.issue.status ? ` (${i.issue.status})` : ''}`}>
                      <a href={i.issue.url} target="_blank" rel="noreferrer noopener">{i.issue.key}</a> {i.issue.summary}
                    </div>
                    <div className="muted small">
                      {[i.issue.type, i.issue.status, ...i.changes]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td className="nowrap">{i.issue.assignee ?? <span className="muted">—</span>}</td>
                  <td className="right nowrap">{i.issue.estimateHours == null ? <span className="muted">—</span> : `${Math.round(i.issue.estimateHours * 10) / 10} h`}</td>
                  <td>
                    <span className={`pill ${i.action === 'new' ? 'added' : i.action === 'update' ? 'changed' : ''}`}>{ACTION[i.action]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {gone.length > 0 && (
        <section className="jira-gone" aria-label="Ya no están en la épica">
          <h4>
            Ya no están en la épica <span className="badge muted-badge">{gone.length}</span>
          </h4>
          <p className="muted small">
            Están en la fase pero Jira ya no las lista en la épica: se movieron a otra, se borraron o no tienes permiso para verlas. Las marcadas se quitan
            del plan (Ctrl+Z las devuelve). Las que tienen avance no se marcan solas.
          </p>
          <ul>
            {gone.map((g) => (
              <li key={g.taskUid} className={removing.has(g.taskUid) ? '' : 'unchecked'}>
                <label className="check-row">
                  <input type="checkbox" checked={removing.has(g.taskUid)} onChange={() => toggleRemove(g.taskUid)} />
                  <span className="ellipsis">
                    <span className="muted">{g.taskId}</span> {g.name}
                  </span>
                  {g.percentComplete > 0 && <span className="muted small nowrap">{Math.round(g.percentComplete * 100)} % hecho</span>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {items && items.length > 0 && (
        <div className="jira-options">
          {mode === 'epic' ? (
            <label title="Cada tarea nueva queda con la restricción «No comenzar antes de» ese día, para que la épica quede en su lugar del roadmap. Vacío: empiezan cuanto antes (al inicio del proyecto o tras sus predecesoras). Las tareas que ya estaban en el plan no cambian de fecha.">
              Las tareas nuevas no empiezan antes del
              <input type="date" value={startNotBefore} onChange={(e) => setStartNotBefore(e.target.value)} />
            </label>
          ) : (
            <label title="Nombre de una fase del plan donde colocar las tareas nuevas. Si no existe, se crea. Vacío: se añaden al final del plan.">
              Tareas nuevas bajo la tarea resumen
              <input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="(vacío: al final del plan)" />
            </label>
          )}
          <label className="check-row" title="Si el responsable de una incidencia no existe como recurso en el plan, se crea con su nombre y se le asigna la tarea.">
            <input type="checkbox" checked={createResources} onChange={(e) => setCreateResources(e.target.checked)} />
            Crear los responsables que no existan como recursos
          </label>
        </div>
      )}
      <Actions
        onCancel={props.onCancel}
        submit={
          !items
            ? 'Buscar'
            : mode === 'epic' && epic?.matchedBy === 'key' && targetTask?.uid === epic.taskUid
              ? `Traer ${total} ${total === 1 ? 'cambio' : 'cambios'}`
              : `Importar ${checked.size}${checked.size ? ` (${counts.new} nuevas, ${counts.update + counts.same} existentes)` : ''}`
        }
        disabled={items != null && total === 0}
      />
    </Modal>
  );
}


const pctText = (v: number) => `${Math.round(v * 100)} %`;
const hText = (v: number) => `${Math.round(v * 10) / 10} h`;

/** today at the end of the working day, as the tracking view sets the status date */
function todayStatus() {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 17);
}

/**
 * Refreshes the plan's Jira tasks (those named «KEY · …») from where their issues stand in Jira:
 * status and time logged become % complete, and optionally work. Jira is only read (D-34).
 */
export function JiraRefreshDialog(props: {
  snapshot: Snapshot;
  run: Run;
  onApply: (body: { issues: JiraIssue[]; updateWork: boolean; statusDate: number | null }) => void;
  onCancel: () => void;
}) {
  const id = props.snapshot.project.id;
  const [items, setItems] = useState<JiraProgressItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updateWork, setUpdateWork] = useState(() => localStorage.getItem('cadence.jira.updateWork') === '1');
  const status = props.snapshot.project.statusDate;
  const today = todayStatus();
  const statusIsToday = status != null && Math.abs(status - today) < 12 * 3_600_000;
  const [setStatus, setSetStatus] = useState(!statusIsToday);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const percentChanges = (i: JiraProgressItem) => i.percentAfter != null && Math.abs(i.percentAfter - i.percentBefore) > 0.005;
  const workChanges = (i: JiraProgressItem) => i.workAfter != null && Math.abs(i.workAfter - i.workBefore) > 0.05;
  const changes = (i: JiraProgressItem) => i.issue != null && (percentChanges(i) || (updateWork && workChanges(i)));

  useEffect(() => {
    api.jiraProgress(id).then(
      (found) => {
        setItems(found);
        setChecked(new Set(found.filter((i) => i.issue && (percentChanges(i) || (updateWork && workChanges(i)))).map((i) => i.key)));
      },
      (e: Error) => setError(e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleWork = (on: boolean) => {
    setUpdateWork(on);
    localStorage.setItem('cadence.jira.updateWork', on ? '1' : '0');
    if (items) setChecked(new Set(items.filter((i) => i.issue && (percentChanges(i) || (on && workChanges(i)))).map((i) => i.key)));
  };
  const toggle = (key: string) => {
    const next = new Set(checked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChecked(next);
  };
  const selectable = items?.filter(changes) ?? [];
  const selected = selectable.filter((i) => checked.has(i.key));
  const all = selectable.length > 0 && selected.length === selectable.length;
  const missing = items?.filter((i) => i.action === 'missing').length ?? 0;

  return (
    <Modal
      title="Actualizar desde Jira"
      wide
      onCancel={props.onCancel}
      onSubmit={() =>
        selected.length > 0 &&
        props.onApply({ issues: selected.map((i) => i.issue!), updateWork, statusDate: setStatus ? today : null })
      }
    >
      <p className="muted small">
        Consulta en Jira el estado actual de las incidencias que ya están en el plan (las tareas «WEB-12 · …») y lo pasa al avance de cada tarea. Solo lee
        de Jira: no cambia nada allí. Todo se deshace con un solo Ctrl+Z.
      </p>
      <details className="help-details">
        <summary>¿Cómo se calcula el avance?</summary>
        <ul className="small">
          <li><strong>Terminada</strong> en Jira (categoría «Done»): 100 %.</li>
          <li><strong>Con tiempo cargado</strong>: cargado ÷ (cargado + restante), igual que la barra de progreso de Jira. Sin terminar, nunca pasa de 99 %.</li>
          <li><strong>Por hacer</strong> sin tiempo cargado: 0 %.</li>
          <li><strong>En curso</strong> sin tiempo cargado: el avance no cambia (Jira no dice cuánto falta).</li>
        </ul>
      </details>

      {error && <p className="warn-text">{error}</p>}
      {!items && !error && <p className="muted">Consultando Jira…</p>}
      {items && (
        <div className="jira-results">
          <table className="data-table jira-refresh">
            <thead>
              <tr>
                <th className="num">
                  <input
                    type="checkbox"
                    checked={all}
                    disabled={selectable.length === 0}
                    aria-label="Seleccionar todas"
                    onChange={() => setChecked(all ? new Set() : new Set(selectable.map((i) => i.key)))}
                  />
                </th>
                <th>Tarea</th>
                <th>En Jira</th>
                <th className="changes">Qué cambia en el plan</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const can = changes(i);
                const words = i.changes.filter((c) => updateWork || !c.startsWith('trabajo '));
                return (
                  <tr key={i.key} className={can && checked.has(i.key) ? '' : 'unchecked'}>
                    <td className="num">
                      {can && <input type="checkbox" checked={checked.has(i.key)} onChange={() => toggle(i.key)} aria-label={`Actualizar ${i.key}`} />}
                    </td>
                    <td className="jira-issue">
                      <div className="ellipsis" title={i.taskName}>
                        {i.issue ? <a href={i.issue.url} target="_blank" rel="noreferrer noopener">{i.key}</a> : i.key}{' '}
                        {i.taskName.slice(i.key.length + 3)}
                      </div>
                    </td>
                    <td>
                      {i.issue ? (
                        <>
                          <span className={`pill ${i.issue.statusCategory === 'done' ? 'good' : i.issue.statusCategory === 'indeterminate' ? 'changed' : ''}`}>
                            {i.issue.status ?? '—'}
                          </span>
                          <div className="muted small">
                            {i.issue.spentHours ? `${hText(i.issue.spentHours)} cargadas` : 'nada cargado'}
                            {i.issue.remainingHours != null && i.issue.statusCategory !== 'done' ? ` · ${hText(i.issue.remainingHours)} restantes` : ''}
                          </div>
                        </>
                      ) : (
                        <span className="pill bad">No encontrada</span>
                      )}
                    </td>
                    <td className="changes">
                      {can ? (
                        words.filter((c) => c.startsWith('avance ') || c.startsWith('trabajo ')).join(' · ')
                      ) : (
                        <span className="muted small">
                          {i.action === 'same' || (i.issue && !can && words.every((c) => c.startsWith('trabajo ')))
                            ? `Sin cambios (${pctText(i.percentBefore)})`
                            : words.join(' · ')}
                        </span>
                      )}
                      {can && words.some((c) => !c.startsWith('avance ') && !c.startsWith('trabajo ')) && (
                        <div className="muted small">{words.filter((c) => !c.startsWith('avance ') && !c.startsWith('trabajo ')).join(' · ')}</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {missing > 0 && (
        <p className="muted small">
          {missing === 1 ? '1 tarea no se encontró' : `${missing} tareas no se encontraron`} en Jira: puede que se haya borrado o movido a otro proyecto, o que tu
          usuario no la pueda ver. Se dejan como están.
        </p>
      )}

      <label className="check-row" title="Además del avance, cambia el trabajo (horas) de cada tarea a lo cargado + lo restante en Jira, para que el trabajo real del plan coincida con las horas cargadas. En tareas de unidades fijas cambia también la duración. Solo en tareas con recursos.">
        <input type="checkbox" checked={updateWork} onChange={(e) => toggleWork(e.target.checked)} />
        Actualizar también el trabajo: horas cargadas + restantes en Jira
      </label>
      <label className="check-row" title="El seguimiento compara lo hecho con lo que debería estar hecho a la fecha de estado. Si traes el avance de hoy, conviene que la fecha de estado sea hoy.">
        <input type="checkbox" checked={setStatus} onChange={(e) => setSetStatus(e.target.checked)} />
        Poner la fecha de estado en hoy ({formatDate(today)}){status != null && !statusIsToday ? `; ahora es ${formatDate(status)}` : ''}
      </label>
      <Actions
        onCancel={props.onCancel}
        submit={selected.length ? `Actualizar ${selected.length} ${selected.length === 1 ? 'tarea' : 'tareas'}` : 'Nada que actualizar'}
        disabled={selected.length === 0}
      />
    </Modal>
  );
}
