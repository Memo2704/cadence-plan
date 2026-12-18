import { useEffect, useMemo, useState } from 'react';
import { api, type FileEntry, type PlanInsertOptions, type PlanInsertPreview, type PlanSource, type Snapshot } from '../api';
import { formatDate, startOfDay, toInputDate } from '../time';
import { Actions, Modal } from './Dialogs';

const PLAN_FILE = /\.(pod|mpp|xml)$/i;

/**
 * Insert another plan (D-58): a plan file from the folder or the computer, copied into this plan as
 * a new phase or inside one of its tasks (a placeholder becomes the phase, like a Jira epic, D-42).
 * The file is read first to show what it holds and which of its people this plan already has.
 */
export function InsertPlanDialog(props: {
  snapshot: Snapshot;
  onInsert: (source: PlanSource, options: PlanInsertOptions, preview: PlanInsertPreview) => void;
  onCancel: () => void;
}) {
  const { snapshot } = props;
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [from, setFrom] = useState<'folder' | 'computer'>('folder');
  const [name, setName] = useState('');
  const [upload, setUpload] = useState<File | null>(null);
  const [preview, setPreview] = useState<PlanInsertPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [target, setTarget] = useState('');
  const [phaseName, setPhaseName] = useState('');
  const [start, setStart] = useState('');
  const [startTouched, setStartTouched] = useState(false);
  const [createPeople, setCreatePeople] = useState(true);
  const [keepFinish, setKeepFinish] = useState(true);

  const own = snapshot.project.file;
  useEffect(() => {
    api.files().then((all) => setFiles(all.filter((f) => PLAN_FILE.test(f.name) && f.name !== own)), () => setFiles([]));
  }, [own]);

  const source: PlanSource | null = from === 'folder' ? (name ? { name } : null) : upload ? { file: upload } : null;

  // read the chosen file: what it holds and who of its people this plan has
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!source) return;
    let live = true;
    setReading(true);
    api
      .insertPlanPreview(snapshot.project.id, source)
      .then((p) => {
        if (!live) return;
        setPreview(p);
        setPhaseName(p.name);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, name, upload, snapshot.project.id]);

  const tasks = useMemo(() => snapshot.tasks.filter((t) => t.name), [snapshot.tasks]);
  const targetTask = target ? tasks.find((t) => String(t.uid) === target) : undefined;

  // the day its tasks start: the file's own start, or the task it goes into, until the user picks one
  useEffect(() => {
    if (startTouched || !preview) return;
    setStart(toInputDate(targetTask ? targetTask.start : preview.start));
  }, [preview, targetTask, startTouched]);

  const newPeople = preview?.people.filter((p) => !p.inPlan) ?? [];
  const keepable = !!targetTask && !targetTask.summary && !targetTask.deadline;
  const count = preview ? preview.tasks + preview.phases : 0;

  const submit = () => {
    if (!source || !preview) return;
    const [y, m, d] = start.split('-').map(Number);
    const options: PlanInsertOptions = {
      where: targetTask ? 'into' : 'new',
      phaseName: targetTask ? undefined : phaseName.trim() || preview.name,
      intoUid: targetTask?.uid,
      start: start ? Date.UTC(y, m - 1, d) : undefined,
      createPeople,
      keepFinish: keepable ? keepFinish : undefined,
    };
    props.onInsert(source, options, preview);
  };

  const shift = preview && start ? shiftDays(start, preview.start) : 0;

  return (
    <Modal title="Insert another plan" wide onCancel={props.onCancel} onSubmit={submit}>
      <p className="muted small">
        Copies the tasks of another plan file into this one: its phases, durations, links, people and their share, constraints and deadlines. The other file is not
        changed and stays apart: later changes to it do not reach this plan. Ctrl+Z undoes the whole insertion.
      </p>
      <div className="chips" role="radiogroup" aria-label="Where the plan comes from">
        <button type="button" role="radio" aria-checked={from === 'folder'} className={`chip${from === 'folder' ? ' active' : ''}`} onClick={() => setFrom('folder')}>
          From the plans folder
        </button>
        <button type="button" role="radio" aria-checked={from === 'computer'} className={`chip${from === 'computer' ? ' active' : ''}`} onClick={() => setFrom('computer')}>
          From your computer
        </button>
      </div>
      {from === 'folder' ? (
        <label>
          Plan
          {files.length === 0 ? (
            <span className="muted small">There are no other plans in the folder. Choose «From your computer».</span>
          ) : (
            <select autoFocus value={name} onChange={(e) => setName(e.target.value)}>
              <option value="">Choose a plan…</option>
              {files.map((f) => (
                <option key={f.name} value={f.name}>{f.name}</option>
              ))}
            </select>
          )}
        </label>
      ) : (
        <label title=".pod: ProjectLibre / OpenProj · .mpp: Microsoft Project · .xml: Microsoft Project XML. It is read here and not kept.">
          Plan file
          <input type="file" accept=".pod,.mpp,.xml" onChange={(e) => setUpload(e.target.files?.[0] ?? null)} />
        </label>
      )}
      {reading && <p className="muted small">Reading the plan…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      {preview && (
        <>
          <p className="small">
            <strong>{preview.name}</strong>: {plural(preview.tasks, 'task')}
            {preview.phases ? ` in ${plural(preview.phases, 'phase')}` : ''}
            {preview.milestones ? `, ${plural(preview.milestones, 'milestone')}` : ''}
            {preview.links ? `, ${plural(preview.links, 'link')}` : ''} · {formatDate(preview.start)} → {formatDate(preview.finish)}
          </p>

          <label title="A new phase at the end of this plan, or a task of it (for example, a placeholder) that becomes the phase holding the inserted tasks.">
            It goes inside
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">A new phase at the end</option>
              {tasks.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {'\u00a0\u00a0'.repeat(t.level)}{t.id} · {t.name}
                </option>
              ))}
            </select>
          </label>
          {targetTask ? (
            <>
              <p className="muted small">
                «{targetTask.name.trim()}» becomes a phase: its dates come from the inserted tasks
                {targetTask.resourceNames ? ', and its people leave it (a phase with people would count their work twice)' : ''}.
              </p>
              {keepable && (
                <label className="check-row" title="As a phase, its finish will come from the inserted tasks. With the deadline the committed date is not lost: the Gantt marks it and Risk warns if the phase finishes later.">
                  <input type="checkbox" checked={keepFinish} onChange={(e) => setKeepFinish(e.target.checked)} />
                  Keep its current finish, {formatDate(targetTask.finish)}, as the phase's deadline
                </label>
              )}
            </>
          ) : (
            <label>
              Phase name
              <input value={phaseName} onChange={(e) => setPhaseName(e.target.value)} />
            </label>
          )}

          <label title="Tasks without links start on this day. Constraint dates and deadlines move by the same number of days.">
            <span className="help-label">Tasks start on</span>
            <input
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setStartTouched(true);
              }}
              required
            />
          </label>
          <p className="muted small">
            {shift === 0
              ? 'The same dates as in the file.'
              : `${Math.abs(shift)} ${Math.abs(shift) === 1 ? 'day' : 'days'} ${shift > 0 ? 'later' : 'earlier'} than in the file: constraint dates and deadlines move with it.`}
          </p>

          {preview.people.length > 0 && (
            <>
              <h3 className="small">People</h3>
              <ul className="insert-people" aria-label="People in the plan file">
                {preview.people.map((p) => (
                  <li key={p.name}>
                    <span className="ellipsis">{p.name}</span>
                    <span className="muted small">
                      {plural(p.tasks, 'task')}
                      {!p.inPlan && p.daysOff ? ` · ${plural(p.daysOff, 'day')} off` : ''}
                    </span>
                    {p.inPlan ? <span className="pill">in this plan</span> : <span className="pill changed">new</span>}
                  </li>
                ))}
              </ul>
              {newPeople.length > 0 && (
                <label className="check-row" title="They get this plan's calendar plus their own days off from the file. Unchecked, their tasks stay without them.">
                  <input type="checkbox" checked={createPeople} onChange={(e) => setCreatePeople(e.target.checked)} />
                  Add the {newPeople.length === 1 ? 'person' : `${newPeople.length} people`} this plan does not have, with their days off
                </label>
              )}
            </>
          )}
          {preview.notes.map((n) => (
            <p key={n} className="muted small">{n}</p>
          ))}
        </>
      )}

      <Actions onCancel={props.onCancel} submit={preview ? `Insert ${plural(count, 'task')}` : 'Insert'} disabled={!preview || !start || reading} />
    </Modal>
  );
}

function plural(n: number, word: string) {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/** Whole days between the file's start and the chosen day. */
function shiftDays(inputDate: string, fileStart: number) {
  const [y, m, d] = inputDate.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - startOfDay(fileStart)) / 864e5);
}
