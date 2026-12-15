import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { api, type IntegrationSettings, type ProjectInfo, type ResourceChanges, type Snapshot, type TaskChanges } from './api';
import { AssistantPanel, type AssistantState, emptyAssistant } from './components/AssistantPanel';
import { CalendarsView } from './components/CalendarsView';
import { PrintReport } from './components/PrintReport';
import { TrackingView } from './components/TrackingView';
import { Tooltips } from './components/Tooltips';
import { CompareView } from './components/CompareView';
import { AdoptDialog, ConfirmCloseDialog, DiscardScenarioDialog, ProjectInfoDialog, ScenarioDialog } from './components/Dialogs';
import { JiraImportDialog, JiraRefreshDialog, SettingsDialog } from './components/Integrations';
import { JIRA_KEY, JiraView } from './components/JiraView';
import { Portfolio } from './components/Portfolio';
import { ProjectView } from './components/ProjectView';
import { ResourcesView } from './components/ResourcesView';
import { MyWorkView } from './components/MyWorkView';
import { RiskView } from './components/RiskView';
import { TeamView } from './components/TeamView';
import { type Section, Sidebar } from './components/Sidebar';
import { formatDate } from './time';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  try {
    const t = localStorage.getItem('cadence.theme');
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** tasks that carry a Jira issue: the name starts with its key («KEY-12 · …», «\tKEY-12\t…», JiraSync.keyOf) */
const JIRA_TASK = JIRA_KEY;

export function App() {
  const [section, setSection] = useState<Section>('portfolio');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [open, setOpen] = useState<ProjectInfo[]>([]);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(0);
  const [toast, setToast] = useState<{ kind: 'error' | 'ok' | 'warn'; text: string } | null>(null);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [saveAs, setSaveAs] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [jiraOpen, setJiraOpen] = useState(false);
  /** Importar de Jira opened from the Jira section, with these tickets */
  const [jiraImportJql, setJiraImportJql] = useState<string | undefined>(undefined);
  const [jiraImportMode, setJiraImportMode] = useState<'epic' | 'jql' | undefined>(undefined);
  const [jiraImportEpic, setJiraImportEpic] = useState<string | undefined>(undefined);
  const [jiraRefreshOpen, setJiraRefreshOpen] = useState(false);
  const [integrations, setIntegrations] = useState<IntegrationSettings | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistant, setAssistant] = useState<AssistantState>(() => emptyAssistant());
  const [thinking, setThinking] = useState(false);
  useEffect(() => {
    api.settings().then(setIntegrations, () => setIntegrations(null));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('cadence.theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), toast.kind === 'ok' ? 3000 : 9000);
    return () => clearTimeout(id);
  }, [toast]);

  const run = useCallback(async (job: () => Promise<unknown>) => {
    setBusy((b) => b + 1);
    try {
      await job();
      return true;
    } catch (e) {
      setToast({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy((b) => b - 1);
    }
  }, []);

  const refreshOpen = useCallback(() => api.openProjects().then(setOpen), []);

  // closing the tab with unsaved work: the browser asks first (recovery copies are the safety net)
  useEffect(() => {
    if (!open.some((p) => p.dirty)) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [open]);
  useEffect(() => {
    run(refreshOpen);
  }, [run, refreshOpen]);

  /** Applies a snapshot returned by the engine (every mutation returns the recalculated project). */
  const apply = useCallback((s: Snapshot) => {
    setSnapshot(s);
    if (s.messages?.length) setToast(engineToast(s));
    setVersion((v) => v + 1);
    setOpen((list) => {
      const i = list.findIndex((p) => p.id === s.project.id);
      if (i < 0) return [...list, s.project];
      const copy = list.slice();
      copy[i] = s.project;
      return copy;
    });
  }, []);

  const load = (job: () => Promise<Snapshot>) =>
    run(async () => {
      apply(await job());
      setSection('project');
    });

  const id = snapshot?.project.id ?? '';
  const mutate = (job: () => Promise<Snapshot>) => run(async () => apply(await job()));

  /** opens a task of any open plan in the project view (Mi trabajo, Mi equipo) */
  const openTaskIn = (pid: string, uid: number) =>
    run(async () => {
      const s = pid === id && snapshot ? snapshot : await api.snapshot(pid);
      apply({ ...s, messages: [], focus: [uid] });
      setSection('project');
    });
  /** a plan changed outside the project view: the open one is redrawn, another only marked as changed */
  const planChanged = (s: Snapshot) =>
    s.project.id === id ? apply(s) : setOpen((list) => list.map((p) => (p.id === s.project.id ? s.project : p)));
  const openPlans = open.filter((p) => !p.scenarioOf).map((p) => p.id).join(',');

  /** the open project is the assistant's proposal: it changes only through the assistant (see Assistant.accept) */
  const isProposal = !!assistant.session && snapshot?.project.id === assistant.scenarioId;
  const proposalNote = () =>
    setToast({ kind: 'warn', text: 'Esto es una propuesta del asistente: pídele los ajustes en el panel, o descártala.' });
  const undo = () => (isProposal ? proposalNote() : snapshot?.project.undoLabel && mutate(() => api.undo(id)));
  const redo = () => (isProposal ? proposalNote() : snapshot?.project.redoLabel && mutate(() => api.redo(id)));

  const askAssistant = async (text: string) => {
    const session = assistant.session;
    if (!session && !snapshot) return false;
    const base = snapshot;
    setThinking(true);
    setAssistant((a) => ({ ...a, messages: [...(session ? a.messages : []), { role: 'user', text }] }));
    const ok = await run(async () => {
      const r = session ? await api.assistantSay(session, text) : await api.assistantStart(id, text);
      setAssistant((a) => ({
        session: r.session,
        scenarioId: r.scenarioId,
        baseId: session ? a.baseId : base!.project.id,
        baseName: session ? a.baseName : base!.project.name,
        changes: r.changes,
        messages: [...a.messages, { role: 'assistant', text: r.reply, changes: r.latest }],
      }));
      await refreshOpen();
      if (r.changes.length > 0) {
        apply(r.scenario);
        if (r.latest.length > 0) setSection('compare');
      }
    });
    if (!ok) setAssistant((a) => ({ ...a, messages: a.messages.slice(0, -1) }));
    setThinking(false);
    return ok;
  };

  const acceptAssistant = () =>
    assistant.session &&
    run(async () => {
      const s = await api.assistantAccept(assistant.session!);
      setAssistant((a) => emptyAssistant([...a.messages, { role: 'note', text: `Aplicado a «${a.baseName}». Ctrl+Z lo deshace de una vez.` }]));
      apply(s);
      await refreshOpen();
      setSection('project');
      setToast({ kind: 'ok', text: 'Propuesta aplicada al plan. Ctrl+Z la deshace de una vez.' });
    });

  const discardAssistant = () =>
    assistant.session &&
    run(async () => {
      const s = await api.assistantDiscard(assistant.session!);
      setAssistant((a) => emptyAssistant([...a.messages, { role: 'note', text: 'Propuesta descartada: el plan no cambió.' }]));
      apply(s);
      await refreshOpen();
      setSection('project');
    });

  // Ctrl+Z / Ctrl+Y (and Ctrl+Shift+Z) outside text fields, like the desktop app
  const undoRef = useRef({ undo, redo });
  undoRef.current = { undo, redo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, [contenteditable="true"]')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) undoRef.current.undo();
      else if (k === 'y' || (k === 'z' && e.shiftKey)) undoRef.current.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const editTask = (uid: number, changes: TaskChanges) => mutate(() => api.updateTask(id, uid, changes));
  const editResource = (uid: number, changes: ResourceChanges) => mutate(() => api.updateResource(id, uid, changes));

  const save = (file?: string) =>
    run(async () => {
      const s = await api.save(id, file);
      apply(s);
      setToast({ kind: 'ok', text: `Guardado en projects/${s.project.file}` });
    });

  const download = (url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.click();
  };

  const doClose = () =>
    run(async () => {
      await api.close(id);
      setSnapshot(null);
      await refreshOpen();
      setSection('portfolio');
    });
  const hasJiraTasks = !!snapshot?.tasks.some((t) => JIRA_TASK.test(t.name));
  const openJiraRefresh = () => (integrations?.jira.configured ? setJiraRefreshOpen(true) : setSettingsOpen(true));
  const closeProject = () => (snapshot?.project.dirty ? setConfirmClose(true) : doClose());
  /** a scenario is a throwaway copy: discarding closes it and goes back to its base plan */
  const discardScenario = () =>
    run(async () => {
      const base = snapshot?.project.scenarioOf;
      await api.close(id);
      await refreshOpen();
      if (base) {
        apply(await api.snapshot(base));
        setSection('project');
      } else {
        setSnapshot(null);
        setSection('portfolio');
      }
    });

  return (
    <div className="app">
      <Tooltips />
      <Sidebar section={section} hasProject={!!snapshot} isScenario={!!snapshot?.project.scenarioOf} onSelect={setSection} />
      <div className="main">
        <header className="topbar">
          <FileMenu
            hasProject={!!snapshot}
            onNew={() => load(() => api.create('Nuevo proyecto'))}
            onOpen={() => setSection('portfolio')}
            onSave={() => save()}
            onSaveAs={() => setSaveAs(true)}
            onDownload={() => download(api.downloadUrl(id))}
            onExport={() => download(api.exportUrl(id))}
            onReport={() => setReportOpen(true)}
            onUndo={undo}
            onRedo={redo}
            undoLabel={snapshot?.project.undoLabel ?? null}
            redoLabel={snapshot?.project.redoLabel ?? null}
            onRecalculate={() => mutate(() => api.recalculate(id))}
            onInfo={() => setInfoOpen(true)}
            onScenario={() => setScenarioOpen(true)}
            onJira={() => (integrations?.jira.configured ? setJiraOpen(true) : setSettingsOpen(true))}
            onJiraRefresh={openJiraRefresh}
            hasJiraTasks={hasJiraTasks}
            onClose={closeProject}
          />
          {snapshot ? (
            <div className="title">
              <ProjectName value={snapshot.project.name} onChange={(name) => mutate(() => api.rename(id, name))} />
              {snapshot.project.scenarioOf && (
                <button className="scenario-pill" onClick={() => setSection('compare')} title="Ver la comparación con el plan base">
                  <Icon name={isProposal ? 'sparkle' : 'compare'} size={13} />{' '}
                  {isProposal ? 'Propuesta del asistente para' : 'Escenario de'} «{snapshot.project.scenarioBaseName}»
                </button>
              )}
              <span className="muted meta">
                <button className="link-btn" onClick={() => setInfoOpen(true)} title="Inicio y fin del proyecto. Clic para ver o cambiar la información del proyecto: fecha de inicio, fecha de estado, responsable y notas.">
                  {formatDate(snapshot.project.start)} → {formatDate(snapshot.project.finish)}
                </button>{' '}
                · {snapshot.tasks.length} tareas · {snapshot.project.file ?? 'sin guardar'}
                {snapshot.project.dirty && (
                  <span className="dot" title="Hay cambios sin guardar en el archivo. Se guardan copias de recuperación cada minuto, pero para conservarlos usa Guardar." aria-label="Cambios sin guardar" />
                )}
              </span>
            </div>
          ) : (
            <div className="title"><span className="muted">Abre o crea un proyecto para empezar</span></div>
          )}
          <div className="topbar-right">
            {busy > 0 && <span className="spinner" role="status" aria-label="Trabajando" />}
            {snapshot && (
              <div className="toolbar-group" role="group" aria-label="Historial">
                <button
                  className="btn icon"
                  onClick={undo}
                  disabled={!snapshot.project.undoLabel}
                  title={snapshot.project.undoLabel ? `Deshacer: ${snapshot.project.undoLabel} (Ctrl+Z)` : 'Nada que deshacer'}
                  aria-label="Deshacer"
                >
                  <Icon name="undo" />
                </button>
                <button
                  className="btn icon"
                  onClick={redo}
                  disabled={!snapshot.project.redoLabel}
                  title={snapshot.project.redoLabel ? `Rehacer: ${snapshot.project.redoLabel} (Ctrl+Y)` : 'Nada que rehacer'}
                  aria-label="Rehacer"
                >
                  <Icon name="redo" />
                </button>
              </div>
            )}
            {snapshot && (
              <button
                className="btn primary"
                onClick={() => save()}
                title={snapshot.project.file ? `Guarda los cambios en ${snapshot.project.file} (carpeta de proyectos)` : 'Guarda el proyecto como .pod en la carpeta de proyectos'}
              >
                Guardar
              </button>
            )}
            <button
              className={`btn ${assistantOpen ? 'active' : ''}`}
              onClick={() => setAssistantOpen(!assistantOpen)}
              aria-pressed={assistantOpen}
              title={'Asistente de planificación: pide cambios al plan con tus palabras (por ejemplo, «asigna estas tareas a Ana en enero»).\nPrepara una propuesta en una copia; nada cambia hasta que la apliques.'}
            >
              <Icon name="sparkle" /> Asistente{assistant.session && assistant.changes.length > 0 && <span className="dot" aria-label="Propuesta pendiente" />}
            </button>
            <button className="btn icon" onClick={() => setSettingsOpen(true)} aria-label="Ajustes de integraciones" title="Ajustes: conexión con Jira (solo lectura) y con el modelo del asistente. Los tokens se guardan solo en este equipo.">
              <Icon name="sliders" />
            </button>
            <button
              className="btn icon"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}
              title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
        </header>

        <main className="content">
          {section === 'portfolio' && (
            <Portfolio
              open={open}
              activeId={snapshot?.project.id ?? null}
              run={run}
              onActivate={(pid) => load(() => api.snapshot(pid))}
              onCreate={() => load(() => api.create('Nuevo proyecto'))}
              onOpenFile={(f) => load(() => api.open(f))}
              onOpenSample={(f) => load(() => api.openSample(f))}
              onUpload={(f) => load(() => api.upload(f))}
              onOpenRecovery={(f) => load(() => api.openRecovery(f))}
            />
          )}
          {section === 'project' && snapshot && (
            <ProjectView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              onEdit={editTask}
              onAdd={(after) => mutate(() => api.addTask(id, after != null ? { afterUid: after } : {}))}
              onDelete={(uids) => mutate(() => api.deleteTasks(id, uids))}
              onIndent={(uids, delta) => mutate(() => api.indentTasks(id, uids, delta))}
              onMove={(uids, target, where) => mutate(() => api.moveTasks(id, uids, target, where))}
              onAddResource={(name) => mutate(() => api.addResource(id, name))}
              onClearLeveling={() => mutate(() => api.clearLeveling(id))}
              onLevel={(resourceUid) => mutate(() => api.level(id, resourceUid))}
            />
          )}
          {section === 'tracking' && snapshot && (
            <TrackingView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              run={run}
              mutate={mutate}
              onJiraRefresh={hasJiraTasks ? openJiraRefresh : undefined}
              onOpenTask={(uid) => {
                setSnapshot({ ...snapshot, focus: [uid] });
                setSection('project');
              }}
            />
          )}
          {section === 'resources' && snapshot && (
            <ResourcesView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              onAdd={() => mutate(() => api.addResource(id))}
              onDelete={(uid) => mutate(() => api.deleteResource(id, uid))}
              onEdit={editResource}
            />
          )}
          {section === 'calendars' && snapshot && (
            <CalendarsView key={snapshot.project.id} snapshot={snapshot} version={version} run={run} mutate={mutate} />
          )}
          {section === 'compare' && snapshot?.project.scenarioOf && (
            <CompareView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              run={run}
              onShowGantt={() => setSection('project')}
              onAdopt={isProposal ? acceptAssistant : () => setAdoptOpen(true)}
              onDiscard={isProposal ? discardAssistant : () => setDiscardOpen(true)}
              adoptLabel={isProposal ? 'Aplicar al plan' : undefined}
              discardLabel={isProposal ? 'Descartar propuesta' : undefined}
            />
          )}
          {section === 'compare' && !snapshot?.project.scenarioOf && (
            <div className="not-available">
              <h2>Comparar escenarios</h2>
              <p className="muted">Crea un escenario desde Archivo → Nuevo escenario… para ver cómo quedaría el plan con otros recursos.</p>
            </div>
          )}
          {section === 'risk' && snapshot && (
            <RiskView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              onOpenTask={(uid) => {
                setSnapshot({ ...snapshot, focus: [uid] });
                setSection('project');
              }}
            />
          )}
          {section === 'jira' && snapshot && (
            <JiraView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              run={run}
              integrations={integrations}
              onIntegrations={setIntegrations}
              onSettings={() => setSettingsOpen(true)}
              onOpenTask={(uid) => {
                setSnapshot({ ...snapshot, focus: [uid] });
                setSection('project');
              }}
              onImport={(jql) => {
                setJiraImportJql(jql);
                setJiraOpen(true);
              }}
              onImportEpic={(key) => {
                setJiraImportJql(undefined);
                setJiraImportMode('epic');
                setJiraImportEpic(key);
                setJiraOpen(true);
              }}
            />
          )}
          {section === 'mywork' && (
            <MyWorkView open={open} version={version} run={run} onChanged={planChanged} onOpenTask={openTaskIn} onPortfolio={() => setSection('portfolio')} />
          )}
          {section === 'team' && (
            <TeamView openKey={openPlans} version={version} run={run} onOpenTask={openTaskIn} onPortfolio={() => setSection('portfolio')} />
          )}
        </main>
      </div>

      {saveAs && snapshot && (
        <SaveAsDialog
          initial={snapshot.project.file ?? `${snapshot.project.name}.pod`}
          onCancel={() => setSaveAs(false)}
          onSave={(name) => {
            setSaveAs(false);
            save(name);
          }}
        />
      )}
      {reportOpen && snapshot && <PrintReport snapshot={snapshot} onClose={() => setReportOpen(false)} />}
      {infoOpen && snapshot && (
        <ProjectInfoDialog
          project={snapshot.project}
          onCancel={() => setInfoOpen(false)}
          onSave={(changes) => {
            setInfoOpen(false);
            if (Object.keys(changes).length) mutate(() => api.updateProject(id, changes));
          }}
        />
      )}
      {scenarioOpen && snapshot && (
        <ScenarioDialog
          snapshot={snapshot}
          onCancel={() => setScenarioOpen(false)}
          onCreate={(body) => {
            setScenarioOpen(false);
            run(async () => {
              apply(await api.createScenario(id, body));
              await refreshOpen();
              setSection('compare');
            });
          }}
        />
      )}
      {settingsOpen && <SettingsDialog run={run} onSaved={setIntegrations} onCancel={() => setSettingsOpen(false)} />}
      {jiraOpen && snapshot && (
        <JiraImportDialog
          snapshot={snapshot}
          run={run}
          initialJql={jiraImportJql}
          initialMode={jiraImportMode}
          initialEpic={jiraImportEpic}
          onCancel={() => {
            setJiraOpen(false);
            setJiraImportJql(undefined);
            setJiraImportMode(undefined);
            setJiraImportEpic(undefined);
          }}
          onImport={(body) => {
            setJiraOpen(false);
            setJiraImportJql(undefined);
            setJiraImportMode(undefined);
            setJiraImportEpic(undefined);
            run(async () => {
              apply(await api.jiraImport(id, body));
              const n = body.issues.length, gone = body.removeUids?.length ?? 0;
              const what = [
                n ? `${n} ${n === 1 ? 'incidencia' : 'incidencias'} de Jira en el plan` : '',
                gone ? `${gone} ${gone === 1 ? 'tarea quitada: ya no estaba' : 'tareas quitadas: ya no estaban'} en la épica` : '',
              ].filter(Boolean);
              setToast({ kind: 'ok', text: `${what.join('; ')}. Ctrl+Z lo deshace todo.` });
            });
          }}
        />
      )}
      {jiraRefreshOpen && snapshot && (
        <JiraRefreshDialog
          snapshot={snapshot}
          run={run}
          onCancel={() => setJiraRefreshOpen(false)}
          onApply={(body) => {
            setJiraRefreshOpen(false);
            run(async () => {
              apply(await api.jiraProgressApply(id, body));
              setToast({ kind: 'ok', text: `${body.issues.length} ${body.issues.length === 1 ? 'tarea actualizada' : 'tareas actualizadas'} desde Jira. Ctrl+Z lo deshace.` });
            });
          }}
        />
      )}
      {discardOpen && snapshot?.project.scenarioOf && (
        <DiscardScenarioDialog
          scenario={snapshot.project.name}
          base={snapshot.project.scenarioBaseName ?? ''}
          onCancel={() => setDiscardOpen(false)}
          onDiscard={() => {
            setDiscardOpen(false);
            discardScenario();
          }}
        />
      )}
      {adoptOpen && snapshot?.project.scenarioOf && (
        <AdoptDialog
          scenario={snapshot.project.name}
          base={snapshot.project.scenarioBaseName ?? ''}
          onCancel={() => setAdoptOpen(false)}
          onAdopt={() => {
            setAdoptOpen(false);
            run(async () => {
              apply(await api.adopt(id));
              await refreshOpen();
              setSection('project');
              setToast({ kind: 'ok', text: 'El escenario es ahora el plan. Guarda para escribirlo en el archivo.' });
            });
          }}
        />
      )}
      {confirmClose && snapshot && (
        <ConfirmCloseDialog
          name={snapshot.project.name}
          onCancel={() => setConfirmClose(false)}
          onDiscard={() => {
            setConfirmClose(false);
            doClose();
          }}
          onSave={async () => {
            setConfirmClose(false);
            if (await save()) doClose();
          }}
        />
      )}
      {assistantOpen && (
        <AssistantPanel
          state={assistant}
          target={snapshot && !isProposal ? snapshot.project.name : null}
          configured={!!integrations?.ai.configured}
          model={integrations?.ai.model ?? null}
          thinking={thinking}
          onSend={askAssistant}
          onAccept={acceptAssistant}
          onDiscard={discardAssistant}
          onShowCompare={() => run(async () => { if (!isProposal) apply(await api.snapshot(assistant.scenarioId!)); setSection('compare'); })}
          onShowGantt={() => run(async () => { if (!isProposal) apply(await api.snapshot(assistant.scenarioId!)); setSection('project'); })}
          onSettings={() => setSettingsOpen(true)}
          onClose={() => setAssistantOpen(false)}
        />
      )}
      {toast && (
        <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'} onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );
}

/** Engine dialogs arrive with the snapshot; confirmations were auto-answered, so say so and point to undo. */
function engineToast(s: Snapshot): { kind: 'error' | 'warn' | 'ok'; text: string } {
  const lines = s.messages.map((m) => {
    if (m.level === 'answered-ok') return `El motor aceptó automáticamente: «${m.text}»`;
    if (m.level === 'answered-no') return `El motor respondió «No» a: «${m.text}»`;
    return m.text;
  });
  const undoHint = s.project.undoLabel && s.messages.some((m) => m.level === 'answered-ok') ? ' Puedes deshacerlo con Ctrl+Z.' : '';
  const kind = s.messages.some((m) => m.level === 'error') ? 'error' : s.messages.every((m) => m.level === 'info') ? 'ok' : 'warn';
  return { kind, text: lines.join('\n') + undoHint };
}

function FileMenu(props: {
  hasProject: boolean;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onDownload: () => void;
  onExport: () => void;
  onUndo: () => void;
  onRedo: () => void;
  undoLabel: string | null;
  redoLabel: string | null;
  onRecalculate: () => void;
  onInfo: () => void;
  onScenario: () => void;
  onJira: () => void;
  onJiraRefresh: () => void;
  hasJiraTasks: boolean;
  onReport: () => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const item = (label: string, action: () => void, needsProject = true, hint?: string, enabled = true, help?: string) => (
    <button
      role="menuitem"
      className="menu-item"
      title={help}
      disabled={(needsProject && !props.hasProject) || !enabled}
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      <span>{label}</span>
      {hint && <span className="muted">{hint}</span>}
    </button>
  );
  return (
    <div className="file-menu" ref={ref}>
      <button className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Archivo <Icon name="chevronDown" size={14} /></button>
      {open && (
        <div className="menu" role="menu">
          {item('Nuevo proyecto', props.onNew, false, undefined, true, 'Crea un proyecto vacío que empieza hoy.')}
          {item('Abrir…', props.onOpen, false, undefined, true, 'Va a la Cartera: proyectos de la carpeta, ejemplos y subir un archivo .pod, .mpp o .xml.')}
          <hr />
          {item('Información del proyecto…', props.onInfo, true, undefined, true, 'Nombre, fecha de inicio, fecha de estado (la fecha a la que se mide el avance), responsable y notas.')}
          {item('Nuevo escenario…', props.onScenario, true, undefined, true, 'Una copia del plan para probar cambios de recursos («¿y si Ana no está en marzo?») sin tocar el original, y compararla con él.')}
          {item('Importar de Jira…', props.onJira, true, undefined, true, 'Trae incidencias de Jira como tareas, con vista previa. Solo lee de Jira: nunca crea ni cambia nada allí.')}
          {item(
            'Actualizar desde Jira…',
            props.onJiraRefresh,
            true,
            undefined,
            props.hasJiraTasks,
            props.hasJiraTasks
              ? 'Consulta el estado y las horas cargadas de las incidencias que ya están en el plan y actualiza el avance de sus tareas, con vista previa. Solo lee de Jira.'
              : 'Actualiza el avance de las tareas que vienen de Jira. El plan todavía no tiene ninguna: usa «Importar de Jira…» primero.',
          )}
          <hr />
          {item('Guardar', props.onSave, true, '.pod', true, 'Guarda en la carpeta de proyectos, en formato .pod (el de ProjectLibre).')}
          {item('Guardar como…', props.onSaveAs, true, undefined, true, 'Guarda una copia con otro nombre en la carpeta de proyectos.')}
          {item('Descargar .pod', props.onDownload, true, undefined, true, 'Descarga el archivo a tu equipo, por ejemplo para enviarlo. No cuenta como guardar.')}
          {item('Exportar a PDF…', props.onReport, true, 'informe', true, 'Informe imprimible con cifras clave, cronograma simplificado, hitos y plan detallado.')}
          {item('Exportar MS Project XML', props.onExport, true, undefined, true, 'Descarga el plan en el formato XML de Microsoft Project, para abrirlo en MS Project u otras herramientas.')}
          <hr />
          {item(props.undoLabel ? `Deshacer: ${props.undoLabel}` : 'Deshacer', props.onUndo, true, 'Ctrl+Z', !!props.undoLabel)}
          {item(props.redoLabel ? `Rehacer: ${props.redoLabel}` : 'Rehacer', props.onRedo, true, 'Ctrl+Y', !!props.redoLabel)}
          <hr />
          {item('Recalcular', props.onRecalculate, true, undefined, true, 'Vuelve a calcular todas las fechas del plan. Normalmente no hace falta: el plan se recalcula con cada cambio.')}
          {item('Cerrar proyecto', props.onClose, true, undefined, true, 'Cierra el proyecto. Si hay cambios sin guardar, pregunta antes.')}
        </div>
      )}
    </div>
  );
}

function ProjectName({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft == null)
    return (
      <button className="project-name" title="Renombrar proyecto" onClick={() => setDraft(value)}>
        {value}
      </button>
    );
  const done = (commit: boolean) => {
    if (commit && draft.trim() && draft !== value) onChange(draft.trim());
    setDraft(null);
  };
  return (
    <input
      autoFocus
      className="project-name-input"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') done(false);
      }}
      onBlur={() => done(true)}
      aria-label="Nombre del proyecto"
    />
  );
}

function SaveAsDialog(props: { initial: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(props.initial);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="saveas-title" onMouseDown={props.onCancel}>
      <form
        className="dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) props.onSave(name.trim());
        }}
      >
        <h2 id="saveas-title">Guardar como</h2>
        <label>
          Nombre del archivo en la carpeta de proyectos
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onCancel}>Cancelar</button>
          <button type="submit" className="btn primary">Guardar</button>
        </div>
      </form>
    </div>
  );
}
