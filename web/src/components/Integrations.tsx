import { useEffect, useMemo, useState } from 'react';
import { api, type IntegrationSettings, type JiraPreviewItem, type Snapshot } from '../api';
import { Actions, Modal } from './Dialogs';

type Run = (job: () => Promise<unknown>) => Promise<boolean>;

/**
 * Connections to company services. Tokens are typed here once and stored by the backend in
 * the user's home folder; the browser never gets them back (only "hay un token guardado").
 */
export function SettingsDialog(props: { run: Run; onSaved: (s: IntegrationSettings) => void; onCancel: () => void }) {
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [jiraUrl, setJiraUrl] = useState('');
  const [jiraToken, setJiraToken] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiUrl, setAiUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiToken, setAiToken] = useState('');
  const [aiResult, setAiResult] = useState<{ ok: boolean; text: string } | null>(null);
  const { run } = props;

  useEffect(() => {
    run(async () => {
      const s = await api.settings();
      setSettings(s);
      setJiraUrl(s.jira.baseUrl ?? '');
      setAiUrl(s.ai.baseUrl ?? '');
      setAiModel(s.ai.model ?? '');
    });
  }, [run]);

  const saveJira = async () => {
    const s = await api.saveJira(jiraUrl.trim(), jiraToken ? jiraToken : undefined);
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
    const s = await api.saveAi(aiUrl.trim(), aiModel.trim(), aiToken ? aiToken : undefined);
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

  if (!settings) return null;
  return (
    <Modal title="Ajustes de integraciones" wide onCancel={props.onCancel} onSubmit={() => run(async () => { await saveJira(); await saveAi(); props.onCancel(); })}>
      <p className="muted small">
        Opcionales y apagadas mientras no las configures. Los tokens se guardan en <code>{settings.file}</code>, fuera del proyecto y del
        repositorio, y el navegador nunca los recibe de vuelta.
      </p>
      <fieldset className="settings-group">
        <legend>Jira (Data Center / Server) · solo lectura</legend>
        <label>
          Dirección de Jira
          <input value={jiraUrl} onChange={(e) => setJiraUrl(e.target.value)} placeholder="https://jira.empresa.com" inputMode="url" />
        </label>
        <label>
          Token de acceso personal
          <input
            type="password"
            autoComplete="off"
            value={jiraToken}
            onChange={(e) => setJiraToken(e.target.value)}
            placeholder={settings.jira.hasToken ? 'Hay un token guardado; escribe otro para reemplazarlo' : 'Perfil de Jira → Tokens de acceso personal'}
          />
        </label>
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
        <legend>Asistente de planificación · API compatible con OpenAI</legend>
        <label title="Dirección de una API compatible con OpenAI (por ejemplo la de GitHub Models o la de tu empresa). Se le añade /chat/completions.">
          Dirección base
          <input value={aiUrl} onChange={(e) => setAiUrl(e.target.value)} placeholder="https://…/v1 (se añade /chat/completions)" inputMode="url" />
        </label>
        <div className="settings-row">
          <label>
            Token
            <input
              type="password"
              autoComplete="off"
              value={aiToken}
              onChange={(e) => setAiToken(e.target.value)}
              placeholder={settings.ai.hasToken ? 'Hay un token guardado; escribe otro para reemplazarlo' : 'Token personal (GitHub Enterprise u otro)'}
            />
          </label>
          <label>
            Modelo
            <input value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="p. ej. gpt-4.1" spellCheck={false} />
          </label>
        </div>
        <div className="settings-actions">
          <button
            type="button"
            className="btn"
            onClick={testAi}
            disabled={!aiUrl.trim() || !aiModel.trim() || (!aiToken && !settings.ai.hasToken)}
          >
            Probar conexión
          </button>
          {settings.ai.hasToken && (
            <button
              type="button"
              className="btn danger"
              onClick={() => run(async () => {
                const s = await api.saveAi(aiUrl.trim(), aiModel.trim(), '');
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

/**
 * Jira → plan: a JQL search, a preview of what each issue would do to the plan, and an import
 * of the checked ones as a single undo step. Issues are matched to tasks by key ("WEB-12 · …").
 */
export function JiraImportDialog(props: {
  snapshot: Snapshot;
  run: Run;
  onImport: (body: { issues: JiraPreviewItem['issue'][]; group: string; createResources: boolean }) => void;
  onCancel: () => void;
}) {
  const [jql, setJql] = useState(() => localStorage.getItem('cadence.jira.jql') ?? 'project = ABC AND sprint in openSprints() ORDER BY rank');
  const [max, setMax] = useState(200);
  const [items, setItems] = useState<JiraPreviewItem[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState('Jira');
  const [createResources, setCreateResources] = useState(true);
  const [searching, setSearching] = useState(false);
  const id = props.snapshot.project.id;

  const search = () => {
    localStorage.setItem('cadence.jira.jql', jql);
    setSearching(true);
    props.run(async () => {
      try {
        const found = await api.jiraSearch(id, jql, max);
        setItems(found);
        setChecked(new Set(found.filter((i) => i.action !== 'same').map((i) => i.issue.key)));
      } finally {
        setSearching(false);
      }
    });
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

  return (
    <Modal
      title="Importar de Jira"
      wide
      onCancel={props.onCancel}
      onSubmit={() => {
        if (!items || checked.size === 0) return search();
        props.onImport({ issues: items.filter((i) => checked.has(i.issue.key)).map((i) => i.issue), group: group.trim(), createResources });
      }}
    >
      <p className="muted small">
        Solo lectura: se consulta Jira y se crean o actualizan tareas en este plan. Cada tarea lleva la clave de su incidencia («WEB-12 · …»),
        así que importar de nuevo actualiza en lugar de duplicar. Todo se deshace con un solo Ctrl+Z.
      </p>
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
              if (jql.trim()) search();
            }}
          />
        </label>
        <label className="narrow" title="Número máximo de incidencias que se traen (hasta 500).">
          Máximo
          <input type="number" min={1} max={500} value={max} onChange={(e) => setMax(Number(e.target.value) || 200)} />
        </label>
        <button type="button" className="btn" onClick={search} disabled={!jql.trim() || searching}>
          {searching ? 'Buscando…' : 'Buscar'}
        </button>
      </div>

      {items && (items.length === 0 ? (
        <p className="muted">La consulta no devolvió incidencias.</p>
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
                      {[i.issue.status, ...i.changes]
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

      {items && items.length > 0 && (
        <div className="jira-options">
          <label title="Nombre de una fase del plan donde colocar las tareas nuevas. Si no existe, se crea. Vacío: se añaden al final del plan.">
            Tareas nuevas bajo la tarea resumen
            <input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="(vacío: al final del plan)" />
          </label>
          <label className="check-row" title="Si el responsable de una incidencia no existe como recurso en el plan, se crea con su nombre y se le asigna la tarea.">
            <input type="checkbox" checked={createResources} onChange={(e) => setCreateResources(e.target.checked)} />
            Crear los responsables que no existan como recursos
          </label>
        </div>
      )}
      <Actions
        onCancel={props.onCancel}
        submit={!items ? 'Buscar' : `Importar ${checked.size}${checked.size ? ` (${counts.new} nuevas, ${counts.update + counts.same} existentes)` : ''}`}
        disabled={items != null && checked.size === 0}
      />
    </Modal>
  );
}
