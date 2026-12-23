import { useEffect, useMemo, useState } from 'react';
import { api, type AiModel, type AiProvider, type IntegrationSettings, type JiraEpic, type JiraImportBody, type JiraIssue, type JiraPreviewItem, type JiraProgressItem, type Snapshot } from '../api';
import { Actions, Modal } from './Dialogs';
import { DAY, formatDate, manDays, toInputDate } from '../time';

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
        if (found.length === 0) setAiResult({ ok: false, text: 'The service returned no chat models.' });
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
    <Modal title="Integration settings" wide onCancel={props.onCancel} onSubmit={() => run(async () => { await saveJira(); await saveAi(); props.onCancel(); })}>
      <p className="muted small">
        Optional, and off until you set them up. Tokens are kept in <code>{settings.file}</code>, outside the plan and the
        repository, and the browser never gets them back.
      </p>
      <fieldset className="settings-group">
        <legend>Jira · read only</legend>
        <label title="The address you open Jira with in the browser, without the /browse/… part. If Jira is in a subfolder (https://company.com/jira), include it.">
          Jira address
          <input value={jiraUrl} onChange={(e) => setJiraUrl(e.target.value)} placeholder="https://jira.company.com or https://company.atlassian.net" inputMode="url" />
        </label>
        <label title="Empty: a personal access token is used (Jira Data Center / Server). With a user, it signs in with user and password (or token): on Jira Cloud that is your email with an API token.">
          User or email <span className="muted">(optional)</span>
          <input
            value={jiraUser}
            onChange={(e) => setJiraUser(e.target.value)}
            autoComplete="off"
            placeholder={cloud ? 'Your Atlassian email (required on Jira Cloud)' : 'Empty if you use a personal access token'}
          />
        </label>
        <label>
          {cloud ? 'API token' : jiraUser.trim() ? 'Password or token' : 'Personal access token'}
          <input
            type="password"
            autoComplete="off"
            value={jiraToken}
            onChange={(e) => setJiraToken(e.target.value)}
            placeholder={
              settings.jira.hasToken
                ? 'One is saved; type another to replace it'
                : cloud
                  ? 'id.atlassian.com → Security → API tokens'
                  : 'Jira profile → Personal access tokens'
            }
          />
        </label>
        <p className="muted small">
          {cloud
            ? "Jira Cloud: your email as the user and an API token as the password. Your account's password does not work."
            : "Jira Data Center / Server: leave the user empty and paste a personal access token. If your company has them turned off, type your user and password."}
        </p>
        <div className="settings-actions">
          <button type="button" className="btn" onClick={testJira} disabled={!jiraUrl.trim() || (!jiraToken && !settings.jira.hasToken)}>
            Test connection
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
              Remove token
            </button>
          )}
          {result && <span className={`pill ${result.ok ? 'good' : 'bad'}`}>{result.text}</span>}
        </div>
        <p className="muted small">Cadence Plan only reads from Jira (GET requests): it never creates or changes issues.</p>
      </fieldset>
      <fieldset className="settings-group">
        <legend>Planning assistant</legend>
        <label title="Which model service the assistant connects to.">
          Provider
          <select value={provider} onChange={(e) => changeProvider(e.target.value as AiProvider)}>
            <option value="openai">OpenAI compatible (Azure OpenAI, OpenAI, Ollama…)</option>
            <option value="copilot">GitHub Copilot (with your license)</option>
          </select>
        </label>
        {provider === 'copilot' ? (
          <details className="help-details">
            <summary>How to connect to GitHub Copilot</summary>
            <ul className="small">
              <li>
                <strong>Token:</strong> a GitHub token from an account with a Copilot license. The simplest way, if you have GitHub CLI: in a terminal,{' '}
                <code>gh auth token</code> (it starts with <code>gho_</code>). Classic personal tokens (<code>ghp_</code>) do not work.
              </li>
              <li>
                <strong>Address:</strong> <code>{COPILOT_URL}</code>. If your plan needs it, Copilot Business's (<code>https://api.business.githubcopilot.com</code>)
                or Enterprise's (<code>https://api.enterprise.githubcopilot.com</code>); if your company uses GHE.com, <code>https://copilot-api.SUBDOMAIN.ghe.com</code>.
              </li>
              <li>
                <strong>Model:</strong> press «See models» to choose among the ones your license and organization allow. The assistant needs one that can use
                tools.
              </li>
              <li>
                It is the API that tools such as n8n, LiteLLM or Docker use, but GitHub does not publish it for other apps: it may change without notice. Each message
                counts toward your Copilot quota. Use an account and a usage your company allows.
              </li>
            </ul>
          </details>
        ) : (
          <details className="help-details">
            <summary>Which service can I use?</summary>
            <ul className="small">
              <li>
                Any with the OpenAI API (<code>/chat/completions</code>) and tool calls: your company's Azure OpenAI or Azure AI Foundry
                (<code>https://RESOURCE.openai.azure.com/openai/v1</code>, with its key), OpenAI (<code>https://api.openai.com/v1</code>) or a local model with
                Ollama (<code>http://localhost:11434/v1</code>; the token can be any text).
              </li>
              <li>To use your GitHub Copilot license, choose that provider above.</li>
            </ul>
          </details>
        )}
        <label
          title={
            provider === 'copilot'
              ? "Copilot's API. Change it only if your plan (Business / Enterprise) or your company (GHE.com) uses another one."
              : 'Address of an OpenAI-compatible API, up to the version (…/v1). /chat/completions is added to it.'
          }
        >
          Base address
          <input
            value={aiUrl}
            onChange={(e) => setAiUrl(e.target.value)}
            placeholder={provider === 'copilot' ? COPILOT_URL : 'https://…/v1 (/chat/completions is added)'}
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
                  ? 'A token is saved; type another to replace it'
                  : provider === 'copilot'
                    ? 'GitHub token (e.g. the one from «gh auth token»)'
                    : "The service's API key or token"
              }
            />
          </label>
          <label>
            Model
            {models && models.length > 0 ? (
              <select value={aiModel} onChange={(e) => setAiModel(e.target.value)}>
                {!models.some((m) => m.id === aiModel) && aiModel && <option value={aiModel}>{aiModel}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                    {m.tools === false ? ' · no tools' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="e.g. gpt-4.1, or «See models»" spellCheck={false} />
            )}
          </label>
        </div>
        {provider === 'copilot' && (
          <details className="help-details">
            <summary>Advanced</summary>
            <label title="Header Copilot's API requires to identify the integration. Change it only if your token is refused and your company uses another one.">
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
            Test connection
          </button>
          <button
            type="button"
            className="btn"
            onClick={listModels}
            disabled={!aiUrl.trim() || (!aiToken && !settings.ai.hasToken)}
            title="Saves the address and the token and asks the service for its list of chat models."
          >
            See models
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
              Remove token
            </button>
          )}
          {aiResult && <span className={`pill ${aiResult.ok ? 'good' : 'bad'}`}>{aiResult.text}</span>}
        </div>
        <p className="muted small">
          Using the assistant sends the open plan's names, dates, durations, dependencies and people to the model. Changes
          are proposed on a copy and reach the plan only if you apply them.
        </p>
      </fieldset>
      <Actions onCancel={props.onCancel} submit="Save" />
    </Modal>
  );
}

const ACTION: Record<JiraPreviewItem['action'], string> = { new: 'New', update: 'Updates', same: 'No changes' };

type ImportMode = 'epic' | 'jql';

/** a Jira key at the start of a task name (JiraSync.keyOf) */
const JIRA_KEY = /^\s*(?:\[[^[\]]{1,40}\]\s*)?[\s[(]*[A-Z][A-Z0-9_]*-[0-9]+(?![A-Za-z0-9])/;

/**
 * Jira → plan: an epic with its issues, or a JQL search; a preview of what each issue would do to
 * the plan, and an import of the checked ones as a single undo step. Issues are matched to tasks by
 * key, after its type ("[Bug] WEB-12 · …", D-56). An epic's issues go inside a phase for the epic (D-42).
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

  /** sub-tasks by their parent's key, when both are in the list: the parent becomes a section (D-59) */
  const subtasks = useMemo(() => {
    const m = new Map<string, JiraPreviewItem[]>();
    const keys = new Set(items?.map((i) => i.issue.key));
    items?.forEach((i) => {
      const p = i.issue.parentKey;
      if (p && keys.has(p)) m.set(p, [...(m.get(p) ?? []), i]);
    });
    return m;
  }, [items]);
  /** the sub-tasks an issue will hold in the plan: the checked ones and those already there */
  const holds = (i: JiraPreviewItem) => (subtasks.get(i.issue.key) ?? []).filter((s) => s.taskUid != null || checked.has(s.issue.key));
  const estimate = (i: JiraPreviewItem): number | null => {
    const inside = holds(i).filter((s) => s.issue.estimateHours != null);
    if (holds(i).length === 0) return i.issue.estimateHours;
    return inside.length ? inside.reduce((s, x) => s + x.issue.estimateHours!, 0) : null;
  };

  /** a task goes with its sub-tasks; a sub-task needs its parent there to go inside it */
  const toggle = (key: string) => {
    const next = new Set(checked);
    const on = !next.has(key);
    const item = items?.find((i) => i.issue.key === key);
    if (on) next.add(key);
    else next.delete(key);
    subtasks.get(key)?.forEach((s) => (on ? s.action !== 'same' && next.add(s.issue.key) : next.delete(s.issue.key)));
    const parent = on && item?.issue.parentKey ? items?.find((i) => i.issue.key === item.issue.parentKey) : undefined;
    if (parent && parent.action !== 'same') next.add(parent.issue.key);
    setChecked(next);
  };
  /** what the checked issues add up to: sections count through their sub-tasks */
  const effort = useMemo(() => {
    const leaves = items?.filter((i) => checked.has(i.issue.key) && holds(i).length === 0) ?? [];
    return {
      hours: leaves.reduce((s, i) => s + (i.issue.estimateHours ?? 0), 0),
      without: leaves.filter((i) => i.issue.estimateHours == null).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, checked, subtasks]);
  const all = items != null && items.length > 0 && items.every((i) => checked.has(i.issue.key));
  const where = !epic
    ? ''
    : !targetTask
      ? `A phase «${epic.group}» is created at the end of the plan with the new tasks in it. You can then move it by dragging its row number.`
      : targetTask.summary
        ? `The new tasks go into the phase «${targetTask.name}» (row ${targetTask.id}).`
        : `«${targetTask.name}» (row ${targetTask.id}) becomes a phase with these tasks: its dates and work will come from them` +
          (targetTask.resourceNames ? `, and it is no longer assigned to ${targetTask.resourceNames}, so that work is not counted twice.` : '.');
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
      title="Import from Jira"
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
      <div className="chips jira-modes" role="tablist" aria-label="What to import">
        <button type="button" role="tab" aria-selected={mode === 'epic'} className={`chip${mode === 'epic' ? ' active' : ''}`} onClick={() => switchTo('epic')}
          title="An epic with its issues: they are grouped in a phase of the plan.">
          Epic
        </button>
        <button type="button" role="tab" aria-selected={mode === 'jql'} className={`chip${mode === 'jql' ? ' active' : ''}`} onClick={() => switchTo('jql')}
          title="Any Jira search written in JQL (a sprint, a filter, a version…).">
          JQL query
        </button>
      </div>
      <p className="muted small">
        Read only: Jira is queried and tasks are created or updated in this plan. Each task carries its issue's type and key («[Bug] WEB-12 · …»),
        so importing again updates instead of duplicating. Links such as «blocks», «depends on» or «is needed by» become predecessors, and a person you changed
        in the plan stays unless Jira reassigns the issue. A task with sub-tasks becomes a section with them inside: each one keeps its estimate, and the
        ones without share what is left of the task's. A single Ctrl+Z undoes it all.
      </p>
      {mode === 'epic' ? (
        <div className="jira-query">
          <label className="grow" title="The epic's key (WEB-120) or its link, as you copy it from the browser. Its issues are brought in.">
            Epic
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
            {searching ? 'Searching…' : 'Search'}
          </button>
        </div>
      ) : (
        <div className="jira-query">
          <label className="grow" title="A query in Jira's search language (JQL), the same as in its advanced search. Example: project = WEB AND sprint in openSprints()">
            JQL query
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
          <label className="narrow" title="Most issues to bring in (up to 500).">
            Maximum
            <input type="number" min={1} max={500} value={max} onChange={(e) => setMax(Number(e.target.value) || 200)} />
          </label>
          <button type="button" className="btn" onClick={searchJql} disabled={!jql.trim() || searching}>
            {searching ? 'Searching…' : 'Search'}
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
              <label className="jira-target" title="The plan task that stands for the epic (for example, a placeholder «Checkout»): the issues are created inside it. Or a new phase at the end of the plan.">
                They go inside
                <select value={target} onChange={(e) => chooseTarget(e.target.value)}>
                  <option value="">A new phase: «{epic.group}»</option>
                  {tasks.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {'\u00a0\u00a0'.repeat(t.level)}{t.id} · {t.name}
                      {String(t.uid) === String(epic.taskUid) ? (epic.matchedBy === 'key' ? "  (has the epic's key)" : '  (same name as the epic)') : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">{where}{counts.update + counts.same > 0 ? ' The ones already in the plan are updated where they are.' : ''}</p>
              {linkable && (
                <label className="check-row" title="This way the Jira section compares the phase's dates with the epic's, and importing again finds it even if it is renamed.">
                  <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
                  Link it to the epic: it is renamed «{epic.epic.key} · {targetTask!.name.trim()}»
                </label>
              )}
              {keepable && (
                <label className="check-row" title="As a phase, its finish will come from the epic's tasks. With the deadline the committed date is not lost: the Gantt marks it and Risk warns if the phase finishes later. It can be changed or cleared in the «Deadline» column (Tracking and Baseline views).">
                  <input type="checkbox" checked={keepFinish} onChange={(e) => setKeepFinish(e.target.checked)} />
                  Keep its current finish, {formatDate(targetTask!.finish)}, as the phase's deadline
                </label>
              )}
            </>
          )}
        </div>
      )}

      {items && (items.length === 0 ? (
        gone.length === 0 && <p className="muted">{mode === 'epic' ? 'The epic has no issues, or you are not allowed to see them.' : 'The query returned no issues.'}</p>
      ) : (
        <div className="jira-results">
          <table className="data-table">
            <thead>
              <tr>
                <th className="num">
                  <input
                    type="checkbox"
                    checked={all}
                    aria-label="Select all"
                    onChange={() => setChecked(all ? new Set() : new Set(items.map((i) => i.issue.key)))}
                  />
                </th>
                <th>Issue and what changes in the plan</th>
                <th>Assignee</th>
                <th className="right">Estim.</th>
                <th>Plan</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const section = holds(i).length > 0;
                const nested = !!i.issue.parentKey && subtasks.has(i.issue.parentKey);
                const est = estimate(i);
                return (
                <tr key={i.issue.key} className={`${checked.has(i.issue.key) ? '' : 'unchecked'}${section ? ' section' : ''}${nested ? ' nested' : ''}`}>
                  <td className="num">
                    <input type="checkbox" checked={checked.has(i.issue.key)} onChange={() => toggle(i.issue.key)} aria-label={`Import ${i.issue.key}${nested ? `, sub-task of ${i.issue.parentKey}` : ''}`} />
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
                  <td className="nowrap">{(!section && i.issue.assignee) || <span className="muted">—</span>}</td>
                  <td className="right nowrap" title={section ? 'The sum of its sub-tasks' : undefined}>
                    {est == null ? <span className="muted">—</span> : `${Math.round(est * 100) / 100} h`}
                  </td>
                  <td>
                    <span className={`pill ${i.action === 'new' ? 'added' : i.action === 'update' ? 'changed' : ''}`}>{ACTION[i.action]}</span>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      {gone.length > 0 && (
        <section className="jira-gone" aria-label="No longer in the epic">
          <h4>
            No longer in the epic <span className="badge muted-badge">{gone.length}</span>
          </h4>
          <p className="muted small">
            They are in the phase but Jira no longer lists them in the epic: they moved to another one, were deleted, or you are not allowed to see them. The checked ones are removed
            from the plan (Ctrl+Z brings them back). The ones with progress are not checked by default.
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

      {items && items.length > 0 && checked.size > 0 && (
        <p className="muted small" role="status">
          Checked: {manDays(effort.hours, props.snapshot.project.hoursPerDay)} man-days ({hText(effort.hours)}) estimated in Jira
          {effort.without > 0 && `, and ${effort.without} ${effort.without === 1 ? 'issue' : 'issues'} without an estimate (a new one gets 1 day)`}.
        </p>
      )}
      {items && items.length > 0 && (
        <div className="jira-options">
          {mode === 'epic' ? (
            <label title="Each new task gets the constraint «Start no earlier than» that day, so the epic keeps its place in the roadmap. Empty: they start as soon as possible (at the plan's start or after their predecessors). Tasks already in the plan keep their dates.">
              New tasks start no earlier than
              <input type="date" value={startNotBefore} onChange={(e) => setStartNotBefore(e.target.value)} />
            </label>
          ) : (
            <label title="Name of a phase of the plan to put the new tasks in. If it does not exist, it is created. Empty: they are added at the end of the plan.">
              New tasks under the summary task
              <input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="(empty: at the end of the plan)" />
            </label>
          )}
          <label className="check-row" title="If an issue's assignee is not among the plan's people, they are created with their name and assigned the task.">
            <input type="checkbox" checked={createResources} onChange={(e) => setCreateResources(e.target.checked)} />
            Add to the plan the assignees who are not among its people
          </label>
        </div>
      )}
      <Actions
        onCancel={props.onCancel}
        submit={
          !items
            ? 'Search'
            : mode === 'epic' && epic?.matchedBy === 'key' && targetTask?.uid === epic.taskUid
              ? `Bring ${total} ${total === 1 ? 'change' : 'changes'}`
              : `Import ${checked.size}${checked.size ? ` (${counts.new} new, ${counts.update + counts.same} existing)` : ''}`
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
      title="Update from Jira"
      wide
      onCancel={props.onCancel}
      onSubmit={() =>
        selected.length > 0 &&
        props.onApply({ issues: selected.map((i) => i.issue!), updateWork, statusDate: setStatus ? today : null })
      }
    >
      <p className="muted small">
        Reads from Jira the current status of the issues already in the plan (the tasks «WEB-12 · …») and turns it into each task's progress. It only reads
        from Jira: nothing changes there. A single Ctrl+Z undoes it all.
      </p>
      <details className="help-details">
        <summary>How is progress worked out?</summary>
        <ul className="small">
          <li><strong>Done</strong> in Jira (category «Done»): 100 %.</li>
          <li><strong>With time logged</strong>: logged ÷ (logged + remaining), like Jira's progress bar. While not done, it never goes past 99 %.</li>
          <li><strong>To do</strong> with no time logged: 0 %.</li>
          <li><strong>In progress</strong> with no time logged: progress does not change (Jira does not say how much is left).</li>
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
                    aria-label="Select all"
                    onChange={() => setChecked(all ? new Set() : new Set(selectable.map((i) => i.key)))}
                  />
                </th>
                <th>Task</th>
                <th>In Jira</th>
                <th className="changes">What changes in the plan</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const can = changes(i);
                const words = i.changes.filter((c) => updateWork || !c.startsWith('work '));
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
                            {i.issue.spentHours ? `${hText(i.issue.spentHours)} logged` : 'nothing logged'}
                            {i.issue.remainingHours != null && i.issue.statusCategory !== 'done' ? ` · ${hText(i.issue.remainingHours)} remaining` : ''}
                          </div>
                        </>
                      ) : (
                        <span className="pill bad">Not found</span>
                      )}
                    </td>
                    <td className="changes">
                      {can ? (
                        words.filter((c) => c.startsWith('progress ') || c.startsWith('work ')).join(' · ')
                      ) : (
                        <span className="muted small">
                          {i.action === 'same' || (i.issue && !can && words.every((c) => c.startsWith('work ')))
                            ? `No changes (${pctText(i.percentBefore)})`
                            : words.join(' · ')}
                        </span>
                      )}
                      {can && words.some((c) => !c.startsWith('progress ') && !c.startsWith('work ')) && (
                        <div className="muted small">{words.filter((c) => !c.startsWith('progress ') && !c.startsWith('work ')).join(' · ')}</div>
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
          {missing === 1 ? '1 task was not found' : `${missing} tasks were not found`} in Jira: it may have been deleted or moved to another project, or your
          user may not be allowed to see it. They are left as they are.
        </p>
      )}

      <label className="check-row" title="Besides progress, sets each task's work (hours) to logged + remaining in Jira, so the plan's actual work matches the logged hours. On fixed-units tasks the duration changes too. Only on tasks with people.">
        <input type="checkbox" checked={updateWork} onChange={(e) => toggleWork(e.target.checked)} />
        Also update the work: hours logged + remaining in Jira
      </label>
      <label className="check-row" title="Tracking compares what is done with what should be done by the status date. If you bring in today's progress, the status date should be today.">
        <input type="checkbox" checked={setStatus} onChange={(e) => setSetStatus(e.target.checked)} />
        Set the status date to today ({formatDate(today)}){status != null && !statusIsToday ? `; it is ${formatDate(status)} now` : ''}
      </label>
      <Actions
        onCancel={props.onCancel}
        submit={selected.length ? `Update ${selected.length} ${selected.length === 1 ? 'task' : 'tasks'}` : 'Nothing to update'}
        disabled={selected.length === 0}
      />
    </Modal>
  );
}
