import { useEffect, useMemo, useState } from 'react';
import { api, type Comparison, type CompareAgainst, type FileEntry, type Snapshot, type TaskDelta } from '../api';
import { Icon } from '../icons';
import { DAY, formatDate, hours, money } from '../time';

interface Props {
  snapshot: Snapshot;
  version: number;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  onShowGantt: () => void;
  onAdopt: () => void;
  onDiscard: () => void;
  onSaveBaseline: () => Promise<unknown>;
  /** the assistant's proposals are applied and discarded through the assistant */
  adoptLabel?: string;
  discardLabel?: string;
}

const STATUS: Record<TaskDelta['status'], string> = { same: 'Same', changed: 'Changed', added: 'New', removed: 'Removed' };

/** Calendar days between two dates, signed ("+12 d"). */
function delta(a: number | null, b: number | null) {
  if (a == null || b == null) return null;
  return Math.round((b - a) / DAY);
}
const signed = (d: number | null) => (d == null ? '' : d === 0 ? '0 d' : `${d > 0 ? '+' : '−'}${Math.abs(d)} d`);
const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)} %`);
const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const SOURCES: { id: CompareAgainst; label: string; help: string }[] = [
  { id: 'scenario', label: 'Base plan', help: 'The scenario against the plan it was copied from.' },
  { id: 'saved', label: 'Last saved', help: 'What changed since the plan was last saved: the file on disk against the plan as it is now.' },
  { id: 'baseline', label: 'Baseline', help: 'The plan against its baseline: the dates, work and cost that were approved.' },
  { id: 'file', label: 'Another file', help: 'The plan against another file in the projects folder, such as a copy saved last week. Tasks are matched by name.' },
];

/**
 * Compare (D-50): the open plan against its last saved version, its baseline, another plan file
 * or, for a scenario, the plan it was copied from. Shows what moved and writes a summary to paste
 * into an email or chat. Nothing in the plan changes.
 */
export function CompareView({ snapshot, version, run, onShowGantt, onAdopt, onDiscard, onSaveBaseline, adoptLabel, discardLabel }: Props) {
  const p = snapshot.project;
  const isScenario = !!p.scenarioOf;
  const [source, setSource] = useState<CompareAgainst>(isScenario ? 'scenario' : p.file ? 'saved' : 'baseline');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [file, setFile] = useState('');
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [copied, setCopied] = useState(false);
  const own = p.file?.split(/[\\/]/).pop() ?? '';

  useEffect(() => {
    if (source !== 'file') return;
    api.files().then((all) => {
      const plans = all.filter((f) => /\.(pod|mpp|xml)$/i.test(f.name) && f.name !== own).sort((a, b) => b.modified - a.modified);
      setFiles(plans);
      setFile((f) => f || plans[0]?.name || '');
    }, () => setFiles([]));
  }, [source, own]);

  useEffect(() => {
    if (source === 'file' && !file) {
      setCmp(null);
      setError(files.length ? null : 'There are no other plan files in the projects folder.');
      return;
    }
    let live = true;
    setError(null);
    api.comparison(p.id, source, source === 'file' ? file : undefined).then(
      (c) => live && setCmp(c),
      (e) => {
        if (!live) return;
        setCmp(null);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [p.id, version, source, file, files.length]);

  const tasks = useMemo(
    () => (cmp ? cmp.tasks.filter((t) => !t.summary && (!onlyChanges || t.status !== 'same')) : []),
    [cmp, onlyChanges],
  );
  const summary = useMemo(() => (cmp ? summarize(cmp, p.name) : ''), [cmp, p.name]);
  const sources = SOURCES.filter((s) => s.id !== 'scenario' || isScenario);

  const copy = async () => {
    await navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="compare-view scroll">
      <div className="toolbar">
        <div className="compare-title">
          <h2>{p.name}</h2>
          <span className="muted">compared with</span>
        </div>
        <div className="chips" role="radiogroup" aria-label="Compare with">
          {sources.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={source === s.id} className={`chip${source === s.id ? ' active' : ''}`} title={s.help} onClick={() => setSource(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        {source === 'file' && files.length > 0 && (
          <select className="inline-select" aria-label="Plan file to compare with" value={file} onChange={(e) => setFile(e.target.value)}>
            {files.map((f) => <option key={f.name} value={f.name}>{f.name} · {formatDate(f.modified)}</option>)}
          </select>
        )}
        {source === 'scenario' && (
          <div className="toolbar-group">
            <button className="btn" onClick={onShowGantt} title="Opens the scenario in the Gantt with the original plan's dates drawn as outlines, to see what moves."><Icon name="gantt" /> Show in Gantt</button>
            <button className="btn danger" onClick={onDiscard} title="Closes the scenario without touching the original plan.">{discardLabel ?? 'Discard scenario'}</button>
            <button className="btn primary" onClick={onAdopt} title={
                adoptLabel
                  ? 'Applies these changes to the plan in one step, which Ctrl+Z undoes.'
                  : 'The scenario becomes the plan: it takes its name and file, and the previous plan closes. Nothing is written to disk until you save.'
              }>{adoptLabel ?? 'Adopt as plan'}</button>
          </div>
        )}
        {source === 'baseline' && cmp && (
          <button className="btn" onClick={() => run(onSaveBaseline)} title="Replaces the baseline with the plan as it is now. Ctrl+Z undoes it.">Save new baseline</button>
        )}
      </div>

      {error && (
        <div className="compare-empty">
          <p>{error}</p>
          {source === 'baseline' && (
            <button className="btn primary" onClick={() => run(onSaveBaseline)} title="Saves the dates, work and cost of every task as the approved plan. Ctrl+Z undoes it.">
              Save the plan as baseline
            </button>
          )}
        </div>
      )}
      {!cmp && !error && <div className="empty">Comparing…</div>}

      {cmp && (
        <>
          <p className="muted compare-sub">
            {source === 'scenario' ? `«${cmp.scenarioName}» against «${cmp.baseName}», the plan it was copied from.`
              : source === 'saved' ? `The plan now against its last save${cmp.baseTime ? `, ${stamp.format(cmp.baseTime)}` : ''}.`
              : source === 'baseline' ? 'The plan now against its baseline. Tasks without a baseline were added after it was saved.'
              : `The plan now against «${cmp.baseName}»${cmp.baseTime ? `, saved ${stamp.format(cmp.baseTime)}` : ''}. Tasks are matched by name.`}
          </p>
          <Stats cmp={cmp} />

          <section className="cards">
            <div className="section-head">
              <h2>Summary</h2>
              <button className="btn" onClick={copy} title="Copies the summary as text, ready to paste into an email or chat.">
                <Icon name={copied ? 'check' : 'copy'} /> {copied ? 'Copied' : 'Copy summary'}
              </button>
            </div>
            <pre className="compare-summary">{summary}</pre>
          </section>

          {source !== 'baseline' && (
            <section className="cards">
              <h2>People</h2>
              <table className="data-table">
                <thead>
                  <tr><th>Person</th><th className="right">Work before</th><th className="right">Work now</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {cmp.resources.map((r) => (
                    <tr key={r.name} className={r.inScenario ? '' : 'st-removed'}>
                      <td>{r.name}</td>
                      <td className="right">{hours(r.baseWorkHours)}</td>
                      <td className="right">{hours(r.workHours)}</td>
                      <td>
                        {!r.inScenario ? <span className="pill removed">left the plan</span>
                          : !r.inBase ? <span className="pill added">new</span>
                          : r.overallocated ? <span className="pill bad"><Icon name="alert" size={12} /> overallocated</span>
                          : r.baseOverallocated ? <span className="pill good">resolved</span> : <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="cards">
            <div className="section-head">
              <h2>Tasks</h2>
              <label className="check-row">
                <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />
                Only the ones that changed
              </label>
            </div>
            {tasks.length === 0 ? (
              <p className="muted">{onlyChanges ? 'No task changed.' : 'The plan has no tasks.'}</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr><th className="num">#</th><th>Task</th><th>People</th><th>Finish before</th><th>Finish now</th><th className="right">Δ</th><th className="right">Progress</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {tasks.map((t) => {
                    const d = delta(t.baseFinish, t.finish);
                    const progressed = t.basePercent != null && t.percent != null && Math.abs(t.percent - t.basePercent) >= 0.005;
                    return (
                      <tr key={`${t.uid}-${t.baseUid}`} className={`st-${t.status}`}>
                        <td className="muted num">{t.id}</td>
                        <td className="ellipsis" title={t.name}>{t.name}</td>
                        <td className="ellipsis" title={`${t.baseResources ?? ''} → ${t.resources ?? ''}`}>
                          {(t.baseResources ?? '') !== (t.resources ?? '') && t.status === 'changed' ? (
                            <><span className="muted strike">{t.baseResources || '—'}</span> → {t.resources || '—'}</>
                          ) : (t.resources ?? t.baseResources ?? '')}
                        </td>
                        <td>{formatDate(t.baseFinish)}</td>
                        <td>{formatDate(t.finish)}</td>
                        <td className={`right ${d && d > 0 ? 'worse' : d && d < 0 ? 'better' : ''}`}>{signed(d)}</td>
                        <td className="right">{progressed ? <><span className="muted">{pct(t.basePercent)}</span> → {pct(t.percent)}</> : pct(t.percent ?? t.basePercent)}</td>
                        <td><span className={`pill ${t.status}`}>{STATUS[t.status]}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Stats({ cmp }: { cmp: Comparison }) {
  const finishDelta = delta(cmp.base.finish, cmp.scenario.finish);
  const counts = cmp.tasks.filter((t) => !t.summary).reduce<Record<string, number>>((m, t) => ({ ...m, [t.status]: (m[t.status] ?? 0) + 1 }), {});
  return (
    <div className="stat-grid">
      <Stat label="Project finish" base={formatDate(cmp.base.finish)} value={formatDate(cmp.scenario.finish)}
        delta={signed(finishDelta)} tone={finishDelta == null || finishDelta === 0 ? 'same' : finishDelta > 0 ? 'worse' : 'better'} />
      <Stat label="Cost" base={money(cmp.base.cost)} value={money(cmp.scenario.cost)}
        delta={money(cmp.scenario.cost - cmp.base.cost)} tone={tone(cmp.scenario.cost - cmp.base.cost)} />
      <Stat label="Work" base={hours(cmp.base.workHours)} value={hours(cmp.scenario.workHours)}
        delta={hours(cmp.scenario.workHours - cmp.base.workHours)} tone={tone(cmp.scenario.workHours - cmp.base.workHours)} />
      <Stat label="Tasks" base={String(cmp.base.tasks)} value={String(cmp.scenario.tasks)}
        delta={`${counts.changed ?? 0} changed · ${counts.added ?? 0} new · ${counts.removed ?? 0} removed`} tone="same" />
    </div>
  );
}

const tone = (d: number) => (Math.abs(d) < 0.005 ? 'same' : d > 0 ? 'worse' : 'better');

function Stat(props: { label: string; base: string; value: string; delta: string; tone: 'same' | 'worse' | 'better' }) {
  return (
    <div className="stat">
      <span className="stat-label">{props.label}</span>
      <strong className="stat-value">{props.value}</strong>
      <span className="muted small">before: {props.base}</span>
      <span className={`stat-delta ${props.tone}`}>{props.delta}</span>
    </div>
  );
}

/** «A, B, C and 4 more» */
function list(names: string[], max = 8) {
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** The comparison as plain text, ready to paste into an email or a chat message. */
export function summarize(cmp: Comparison, planName: string) {
  const since =
    cmp.kind === 'saved' ? `since the last save${cmp.baseTime ? ` (${stamp.format(cmp.baseTime)})` : ''}`
      : cmp.kind === 'baseline' ? 'against the baseline'
      : cmp.kind === 'file' ? `since «${cmp.baseName}»${cmp.baseTime ? ` (${stamp.format(cmp.baseTime)})` : ''}`
      : `against «${cmp.baseName}»`;
  const lines = [`${cmp.kind === 'scenario' ? cmp.scenarioName : planName}: changes ${since}`];
  const fd = delta(cmp.base.finish, cmp.scenario.finish);
  lines.push(fd ? `• Finish: ${formatDate(cmp.base.finish)} → ${formatDate(cmp.scenario.finish)} (${signed(fd)})` : `• Finish unchanged: ${formatDate(cmp.scenario.finish)}`);
  if (Math.abs(cmp.scenario.workHours - cmp.base.workHours) >= 0.05)
    lines.push(`• Work: ${hours(cmp.base.workHours)} → ${hours(cmp.scenario.workHours)}`);
  if (Math.abs(cmp.scenario.cost - cmp.base.cost) >= 0.005) lines.push(`• Cost: ${money(cmp.base.cost)} → ${money(cmp.scenario.cost)}`);
  const leaves = cmp.tasks.filter((t) => !t.summary);
  const added = leaves.filter((t) => t.status === 'added');
  const removed = leaves.filter((t) => t.status === 'removed');
  const finished = leaves.filter((t) => t.status === 'changed' && (t.basePercent ?? 0) < 1 && (t.percent ?? 0) >= 1);
  const moved = leaves
    .filter((t) => t.status === 'changed' && (delta(t.baseFinish, t.finish) ?? 0) !== 0)
    .sort((a, b) => Math.abs(delta(b.baseFinish, b.finish)!) - Math.abs(delta(a.baseFinish, a.finish)!));
  if (added.length) lines.push(`• New (${added.length}): ${list(added.map((t) => t.name))}`);
  if (removed.length) lines.push(`• Removed (${removed.length}): ${list(removed.map((t) => t.name))}`);
  if (finished.length) lines.push(`• Finished (${finished.length}): ${list(finished.map((t) => t.name))}`);
  if (moved.length)
    lines.push(`• Moved (${moved.length}): ${list(moved.map((t) => `${t.name} ${signed(delta(t.baseFinish, t.finish))} (now ${formatDate(t.finish)})`), 6)}`);
  const over = cmp.resources.filter((r) => r.inScenario && r.overallocated && !r.baseOverallocated).map((r) => r.name);
  const fixed = cmp.resources.filter((r) => r.inScenario && !r.overallocated && r.baseOverallocated).map((r) => r.name);
  // the baseline does not say who was overallocated then
  if (cmp.kind !== 'baseline' && over.length) lines.push(`• Now overallocated: ${list(over)}`);
  if (cmp.kind !== 'baseline' && fixed.length) lines.push(`• No longer overallocated: ${list(fixed)}`);
  if (lines.length === 2 && !fd) lines.push('• No task changed.');
  return lines.join('\n');
}
