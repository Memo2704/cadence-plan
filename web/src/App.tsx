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
import { EffortDialog } from './components/EffortDialog';
import { InsertPlanDialog } from './components/InsertPlan';
import { JIRA_KEY, JiraView } from './components/JiraView';
import { Portfolio } from './components/Portfolio';
import { ProjectView } from './components/ProjectView';
import { ResourcesView } from './components/ResourcesView';
import { MyWorkView } from './components/MyWorkView';
import { RiskView } from './components/RiskView';
import { TeamView } from './components/TeamView';
import { ITEMS, type Section, Sidebar } from './components/Sidebar';
import { type Command, CommandPalette } from './components/CommandPalette';
import { formatDate, manDays } from './time';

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
  const [insertOpen, setInsertOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  /** Import from Jira opened from the Jira section, with these tickets */
  const [jiraImportJql, setJiraImportJql] = useState<string | undefined>(undefined);
  const [jiraImportMode, setJiraImportMode] = useState<'epic' | 'jql' | undefined>(undefined);
  const [jiraImportEpic, setJiraImportEpic] = useState<string | undefined>(undefined);
  const [jiraRefreshOpen, setJiraRefreshOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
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
    setToast({ kind: 'warn', text: "This is the assistant's proposal: ask it for changes in the panel, or discard it." });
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
      setAssistant((a) => emptyAssistant([...a.messages, { role: 'note', text: `Applied to «${a.baseName}». Ctrl+Z undoes it in one step.` }]));
      apply(s);
      await refreshOpen();
      setSection('project');
      setToast({ kind: 'ok', text: 'Proposal applied to the plan. Ctrl+Z undoes it in one step.' });
    });

  const discardAssistant = () =>
    assistant.session &&
    run(async () => {
      const s = await api.assistantDiscard(assistant.session!);
      setAssistant((a) => emptyAssistant([...a.messages, { role: 'note', text: 'Proposal discarded: the plan did not change.' }]));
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
      if (e.key.toLowerCase() === 'k' && !e.shiftKey) {
        // the command palette (D-53) opens from anywhere, text fields included
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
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
      setToast({ kind: 'ok', text: `Saved to projects/${s.project.file}` });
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

  /** top rows only: a phase already carries the work of what it holds */
  const planWork = snapshot?.tasks.reduce((s, t) => (t.parentUid == null ? s + t.workHours : s), 0) ?? 0;
  const openTask = (uid: number) => {
    if (!snapshot) return;
    setSnapshot({ ...snapshot, focus: [uid] });
    setSection('project');
  };
  const commands = (): Command[] => {
    const out: Command[] = [];
    const act = (cmd: Omit<Command, 'group'>) => out.push({ ...cmd, group: 'Actions' });
    if (snapshot) {
      const p = snapshot.project;
      act({ id: 'save', label: 'Save', icon: 'download', hint: p.file ?? 'not saved yet', run: () => save() });
      act({ id: 'save-as', label: 'Save as…', icon: 'download', run: () => setSaveAs(true) });
      if (p.undoLabel) act({ id: 'undo', label: `Undo: ${p.undoLabel}`, icon: 'undo', hint: 'Ctrl+Z', run: undo });
      if (p.redoLabel) act({ id: 'redo', label: `Redo: ${p.redoLabel}`, icon: 'redo', hint: 'Ctrl+Y', run: redo });
      act({ id: 'jira-epic', label: 'Import a Jira epic…', icon: 'ticket', keywords: 'jira epic tasks', run: () => {
        if (!integrations?.jira.configured) return setSettingsOpen(true);
        setJiraImportJql(undefined);
        setJiraImportMode('epic');
        setJiraImportEpic(undefined);
        setJiraOpen(true);
      } });
      act({ id: 'jira-import', label: 'Import tickets from Jira…', icon: 'ticket', keywords: 'jira jql', run: () => {
        if (!integrations?.jira.configured) return setSettingsOpen(true);
        setJiraImportMode('jql');
        setJiraOpen(true);
      } });
      if (hasJiraTasks) act({ id: 'jira-refresh', label: 'Update progress from Jira…', icon: 'refresh', keywords: 'jira refresh status hours', run: openJiraRefresh });
      act({ id: 'baseline', label: 'Save baseline', icon: 'target', keywords: 'baseline approved plan', run: () => mutate(() => api.saveBaseline(id)) });
      act({ id: 'scenario', label: 'New scenario…', icon: 'compare', keywords: 'what if copy', run: () => setScenarioOpen(true) });
      act({ id: 'insert-plan', label: 'Insert another plan…', icon: 'upload', keywords: 'pod merge import subproject copy tasks', run: () => setInsertOpen(true) });
      act({ id: 'effort', label: 'Effort in man-days, by section…', icon: 'users', keywords: 'man days person days work total phase estimate', run: () => setEffortOpen(true) });
      act({ id: 'report', label: 'Print or export to PDF…', icon: 'file', keywords: 'report pdf print', run: () => setReportOpen(true) });
      act({ id: 'info', label: 'Project information…', icon: 'pencil', keywords: 'start date status date manager notes', run: () => setInfoOpen(true) });
      act({ id: 'recalc', label: 'Recalculate the schedule', icon: 'refresh', run: () => mutate(() => api.recalculate(id)) });
      act({ id: 'close', label: 'Close plan', icon: 'close', run: closeProject });
    }
    act({ id: 'new', label: 'New plan', icon: 'plus', run: () => load(() => api.create('New project')) });
    act({ id: 'open', label: 'Open a plan…', icon: 'folder', keywords: 'portfolio file', run: () => setSection('portfolio') });
    act({ id: 'assistant', label: assistantOpen ? 'Close the assistant' : 'Open the assistant', icon: 'sparkle', run: () => setAssistantOpen(!assistantOpen) });
    act({ id: 'settings', label: 'Settings: Jira and assistant…', icon: 'sliders', keywords: 'token connection', run: () => setSettingsOpen(true) });
    act({ id: 'theme', label: theme === 'dark' ? 'Light theme' : 'Dark theme', icon: theme === 'dark' ? 'sun' : 'moon', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') });
    for (const it of ITEMS)
      if (snapshot || it.id === 'portfolio' || it.id === 'mywork' || it.id === 'team')
        out.push({ id: `go-${it.id}`, label: it.label, group: 'Go to', icon: it.icon, run: () => setSection(it.id) });
    if (snapshot) {
      for (const t of snapshot.tasks)
        out.push({ id: `task-${t.uid}`, label: t.name || '(no name)', group: 'Tasks', hint: `#${t.id} · ${formatDate(t.finish)}`, keywords: t.resourceNames ?? '', run: () => openTask(t.uid) });
      for (const r of snapshot.resources)
        out.push({ id: `person-${r.uid}`, label: r.name, group: 'People', icon: 'user', run: () => setSection('resources') });
    }
    return out;
  };

  return (
    <div className="app">
      <Tooltips />
      {paletteOpen && <CommandPalette commands={commands()} onClose={() => setPaletteOpen(false)} />}
      <Sidebar section={section} hasProject={!!snapshot} onSelect={setSection} />
      <div className="main">
        <header className="topbar">
          <FileMenu
            hasProject={!!snapshot}
            onNew={() => load(() => api.create('New project'))}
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
            onInsertPlan={() => setInsertOpen(true)}
            onJira={() => (integrations?.jira.configured ? setJiraOpen(true) : setSettingsOpen(true))}
            onJiraRefresh={openJiraRefresh}
            hasJiraTasks={hasJiraTasks}
            onClose={closeProject}
          />
          {snapshot ? (
            <div className="title">
              <ProjectName value={snapshot.project.name} onChange={(name) => mutate(() => api.rename(id, name))} />
              {snapshot.project.scenarioOf && (
                <button className="scenario-pill" onClick={() => setSection('compare')} title="See the comparison with the base plan">
                  <Icon name={isProposal ? 'sparkle' : 'compare'} size={13} />{' '}
                  {isProposal ? 'Assistant proposal for' : 'Scenario of'} «{snapshot.project.scenarioBaseName}»
                </button>
              )}
              <span className="muted meta">
                <button className="link-btn" onClick={() => setInfoOpen(true)} title="The plan's start and finish. Click to see or change the project information: start date, status date, manager and notes.">
                  {formatDate(snapshot.project.start)} → {formatDate(snapshot.project.finish)}
                </button>{' '}
                · {snapshot.tasks.length} tasks ·{' '}
                <button className="link-btn" onClick={() => setEffortOpen(true)} title="The plan's total effort. Click to see it by section and copy it.">
                  {manDays(planWork, snapshot.project.hoursPerDay)} man-days
                </button>{' '}
                · {snapshot.project.file ?? 'not saved'}
                {snapshot.project.dirty && (
                  <span className="dot" title="There are unsaved changes. A recovery copy is kept every minute, but use Save to keep them." aria-label="Unsaved changes" />
                )}
              </span>
            </div>
          ) : (
            <div className="title"><span className="muted">Open or create a plan to start</span></div>
          )}
          <div className="topbar-right">
            {busy > 0 && <span className="spinner" role="status" aria-label="Trabajando" />}
            {snapshot && (
              <div className="toolbar-group" role="group" aria-label="Historial">
                <button
                  className="btn icon"
                  onClick={undo}
                  disabled={!snapshot.project.undoLabel}
                  title={snapshot.project.undoLabel ? `Undo: ${snapshot.project.undoLabel} (Ctrl+Z)` : 'Nothing to undo'}
                  aria-label="Undo"
                >
                  <Icon name="undo" />
                </button>
                <button
                  className="btn icon"
                  onClick={redo}
                  disabled={!snapshot.project.redoLabel}
                  title={snapshot.project.redoLabel ? `Redo: ${snapshot.project.redoLabel} (Ctrl+Y)` : 'Nothing to redo'}
                  aria-label="Redo"
                >
                  <Icon name="redo" />
                </button>
              </div>
            )}
            {snapshot && (
              <button
                className="btn primary"
                onClick={() => save()}
                title={snapshot.project.file ? `Saves the changes to ${snapshot.project.file} (projects folder)` : 'Saves the plan as .pod in the projects folder'}
              >
                Save
              </button>
            )}
            <button className="btn palette-btn" onClick={() => setPaletteOpen(true)} title="Search tasks, people, sections and actions (Ctrl+K)." aria-keyshortcuts="Control+K">
              <Icon name="search" /> <span className="palette-btn-text">Search</span> <kbd>Ctrl K</kbd>
            </button>
            <button
              className={`btn ${assistantOpen ? 'active' : ''}`}
              onClick={() => setAssistantOpen(!assistantOpen)}
              aria-pressed={assistantOpen}
              title={'Planning assistant: ask for changes to the plan in your own words (for example, «assign these tasks to Ana in January»).\nIt prepares a proposal on a copy; nothing changes until you apply it.'}
            >
              <Icon name="sparkle" /> Assistant{assistant.session && assistant.changes.length > 0 && <span className="dot" aria-label="Proposal pending" />}
            </button>
            <button className="btn icon" onClick={() => setSettingsOpen(true)} aria-label="Integration settings" title="Settings: the Jira connection (read only) and the assistant's model. Tokens are kept only on this computer.">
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
              onCreate={() => load(() => api.create('New project'))}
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
              onAssignPeople={(uids, people, mode) => mutate(() => api.assignPeople(id, uids, people, mode))}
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
              onDelete={(uid, reassignTo) => mutate(() => api.deleteResource(id, uid, reassignTo))}
              onEdit={editResource}
            />
          )}
          {section === 'calendars' && snapshot && (
            <CalendarsView key={snapshot.project.id} snapshot={snapshot} version={version} run={run} mutate={mutate} />
          )}
          {section === 'compare' && snapshot && (
            <CompareView
              key={snapshot.project.id}
              snapshot={snapshot}
              version={version}
              run={run}
              onShowGantt={() => setSection('project')}
              onAdopt={isProposal ? acceptAssistant : () => setAdoptOpen(true)}
              onDiscard={isProposal ? discardAssistant : () => setDiscardOpen(true)}
              onSaveBaseline={() => mutate(() => api.saveBaseline(id))}
              adoptLabel={isProposal ? 'Apply to the plan' : undefined}
              discardLabel={isProposal ? 'Discard proposal' : undefined}
            />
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
      {effortOpen && snapshot && <EffortDialog snapshot={snapshot} onOpenTask={openTask} onClose={() => setEffortOpen(false)} />}
      {insertOpen && snapshot && (
        <InsertPlanDialog
          snapshot={snapshot}
          onCancel={() => setInsertOpen(false)}
          onInsert={(source, options, preview) => {
            setInsertOpen(false);
            run(async () => {
              apply(await api.insertPlan(id, source, options));
              const n = preview.tasks + preview.phases;
              setToast({ kind: 'ok', text: `«${preview.name}» inserted: ${n} ${n === 1 ? 'task' : 'tasks'}. Ctrl+Z undoes it all.` });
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
                n ? `${n} Jira ${n === 1 ? 'issue' : 'issues'} in the plan` : '',
                gone ? `${gone} ${gone === 1 ? 'task removed: it was' : 'tasks removed: they were'} no longer in the epic` : '',
              ].filter(Boolean);
              setToast({ kind: 'ok', text: `${what.join('; ')}. Ctrl+Z undoes it all.` });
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
              setToast({ kind: 'ok', text: `${body.issues.length} ${body.issues.length === 1 ? 'task updated' : 'tasks updated'} from Jira. Ctrl+Z undoes it.` });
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
              setToast({ kind: 'ok', text: 'The scenario is now the plan. Save to write it to the file.' });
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
    if (m.level === 'answered-ok') return `The engine answered yes automatically: «${m.text}»`;
    if (m.level === 'answered-no') return `The engine answered «No» to: «${m.text}»`;
    return m.text;
  });
  const undoHint = s.project.undoLabel && s.messages.some((m) => m.level === 'answered-ok') ? ' Ctrl+Z undoes it.' : '';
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
  onInsertPlan: () => void;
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
      <button className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>File <Icon name="chevronDown" size={14} /></button>
      {open && (
        <div className="menu" role="menu">
          {item('New plan', props.onNew, false, undefined, true, 'Creates an empty plan that starts today.')}
          {item('Open…', props.onOpen, false, undefined, true, 'Goes to Plans: plans in the folder, samples, and uploading a .pod, .mpp or .xml file.')}
          <hr />
          {item('Project information…', props.onInfo, true, undefined, true, 'Name, start date, status date (the date progress is measured at), manager and notes.')}
          {item('New scenario…', props.onScenario, true, undefined, true, 'A copy of the plan to try changes in people («what if Ana is away in March?») without touching the original, and compare it with it.')}
          {item('Insert another plan…', props.onInsertPlan, true, undefined, true, "Copies the tasks of another plan file (.pod, .mpp or .xml) into this one, as a new phase or inside one of its tasks, with their links and people.")}
          {item('Import from Jira…', props.onJira, true, undefined, true, 'Brings Jira issues in as tasks, with a preview. Only reads from Jira: it never creates or changes anything there.')}
          {item(
            'Update from Jira…',
            props.onJiraRefresh,
            true,
            undefined,
            props.hasJiraTasks,
            props.hasJiraTasks
              ? "Reads the status and logged hours of the issues already in the plan and updates their tasks' progress, with a preview. Only reads from Jira."
              : "Updates the progress of the tasks that come from Jira. The plan has none yet: use «Import from Jira…» first.",
          )}
          <hr />
          {item('Save', props.onSave, true, '.pod', true, "Saves to the projects folder in .pod format (ProjectLibre's).")}
          {item('Save as…', props.onSaveAs, true, undefined, true, 'Saves a copy with another name in the projects folder.')}
          {item('Download .pod', props.onDownload, true, undefined, true, 'Downloads the file to your computer, for instance to send it. It does not count as saving.')}
          {item('Export to PDF…', props.onReport, true, 'report', true, 'A printable report with key figures, a simplified timeline, milestones and the detailed plan.')}
          {item('Export MS Project XML', props.onExport, true, undefined, true, "Downloads the plan in Microsoft Project's XML format, to open it in MS Project or other tools.")}
          <hr />
          {item(props.undoLabel ? `Undo: ${props.undoLabel}` : 'Undo', props.onUndo, true, 'Ctrl+Z', !!props.undoLabel)}
          {item(props.redoLabel ? `Redo: ${props.redoLabel}` : 'Redo', props.onRedo, true, 'Ctrl+Y', !!props.redoLabel)}
          <hr />
          {item('Recalculate', props.onRecalculate, true, undefined, true, "Calculates every date of the plan again. Usually not needed: the plan recalculates with every change.")}
          {item('Close plan', props.onClose, true, undefined, true, 'Closes the plan. If there are unsaved changes, it asks first.')}
        </div>
      )}
    </div>
  );
}

function ProjectName({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft == null)
    return (
      <button className="project-name" title="Rename the plan" onClick={() => setDraft(value)}>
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
      aria-label="Plan name"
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
        <h2 id="saveas-title">Save as</h2>
        <label>
          File name in the projects folder
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onCancel}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </div>
  );
}
