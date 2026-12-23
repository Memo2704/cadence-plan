import { useMemo, useState } from 'react';
import type { Snapshot, Task } from '../api';
import { effortRows, type EffortDetail } from '../effort';
import { Icon } from '../icons';
import { hours, manDays, percent } from '../time';
import { Modal } from './Dialogs';

const DETAIL: { id: EffortDetail; label: string }[] = [
  { id: 'main', label: 'Main sections' },
  { id: 'sections', label: 'All sections' },
  { id: 'tasks', label: 'Sections and tasks' },
];

/**
 * The plan's effort in man-days, in total and by section (D-59). The engine's own work, so it says
 * the same as the Work column; a task with nobody assigned counts as one person for as long as it lasts.
 */
export function EffortDialog(props: { snapshot: Snapshot; onOpenTask: (uid: number) => void; onClose: () => void }) {
  const { project, tasks } = props.snapshot;
  const perDay = project.hoursPerDay || 8;
  const [detail, setDetail] = useState<EffortDetail>('main');
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const { rows, total } = useMemo(() => effortRows(tasks, detail), [tasks, detail]);
  const open = useMemo(() => tasks.filter((t) => !t.summary && !t.resourceNames && t.workHours > 0), [tasks]);
  const openHours = open.reduce((s, t) => s + t.workHours, 0);
  const share = (h: number) => (total.hours > 0 ? percent(h / total.hours) : '');

  const copy = async () => {
    // plain numbers in the browser's own format, so a spreadsheet reads them as numbers
    const n = (h: number) => (h / perDay).toLocaleString(undefined, { useGrouping: false, maximumFractionDigits: 2 });
    const line = (name: string, h: number, left: number) => [name, n(h), n(left)].join('\t');
    const text = [
      ['Section', 'Man-days', 'Left'].join('\t'),
      ...rows.map((r) => line(`${'  '.repeat(r.depth)}${r.name}`, r.hours, r.left)),
      line('Total', total.hours, total.left),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };
  const goTo = (t: Task) => {
    props.onClose();
    props.onOpenTask(t.uid);
  };

  return (
    <Modal title="Effort in man-days" wide onCancel={props.onClose} onSubmit={props.onClose}>
      <dl className="effort-figures">
        <div>
          <dt>Total</dt>
          <dd>{manDays(total.hours, perDay)}</dd>
          <dd className="muted small">{hours(total.hours)} of work</dd>
        </div>
        <div>
          <dt>Left</dt>
          <dd>{manDays(total.left, perDay)}</dd>
          <dd className="muted small">by each task's % done</dd>
        </div>
        <div>
          <dt>Nobody assigned</dt>
          <dd>{manDays(openHours, perDay)}</dd>
          <dd className="muted small">{open.length === 1 ? '1 task' : `${open.length} tasks`}, in the total</dd>
        </div>
      </dl>
      <p className="muted small">
        1 man-day = {perDay} h, the plan's working day. This is work, not duration: two people for 5 days are 10 man-days.
        A task with nobody assigned counts as one person for as long as it lasts.
      </p>
      <div className="effort-bar">
        <div className="chips" role="group" aria-label="Detail">
          {DETAIL.map((d) => (
            <button key={d.id} type="button" className={`chip${detail === d.id ? ' active' : ''}`} aria-pressed={detail === d.id}
              onClick={() => { setDetail(d.id); setCopied(null); }}>
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <div className="effort-table">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col" className="right">Man-days</th>
              <th scope="col" className="right">Left</th>
              <th scope="col" className="right">Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={r.section ? 'section' : undefined}>
                <td className="effort-name" style={{ paddingLeft: `${0.75 + r.depth * 1.1}rem` }}>
                  {r.task ? (
                    <button type="button" className="link-btn ellipsis" onClick={() => goTo(r.task!)} title={`${r.name}\nOpens it in the plan`}>{r.name}</button>
                  ) : (
                    <span className="ellipsis">{r.name}</span>
                  )}
                </td>
                <td className="right">{manDays(r.hours, perDay)}</td>
                <td className="right">{manDays(r.left, perDay)}</td>
                <td className="right muted">{share(r.hours)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">The plan has no tasks yet.</td></tr>}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className="right">{manDays(total.hours, perDay)}</td>
              <td className="right">{manDays(total.left, perDay)}</td>
              <td className="right muted">{share(total.hours)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={copy} disabled={rows.length === 0} title="Copies the rows shown, to paste in a spreadsheet.">
          <Icon name="copy" /> Copy table
        </button>
        <span className="muted small" role="status">
          {copied === 'yes' ? 'Copied: paste it in a spreadsheet' : copied === 'no' ? 'The browser did not allow copying' : ''}
        </span>
        <span className="spacer" />
        <button type="submit" className="btn primary" autoFocus>Close</button>
      </div>
    </Modal>
  );
}
