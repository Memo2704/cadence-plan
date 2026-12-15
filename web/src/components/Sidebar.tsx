import { Logo } from './Logo';
import { Icon, type IconName } from '../icons';

export type Section = 'portfolio' | 'project' | 'tracking' | 'resources' | 'calendars' | 'compare' | 'risk' | 'jira' | 'mywork' | 'team';

export const ITEMS: { id: Section; label: string; icon: IconName; help: string }[] = [
  { id: 'portfolio', label: 'Plans', icon: 'folder', help: 'Open, create or upload plans (.pod, .mpp, .xml) and recover unsaved work.' },
  { id: 'project', label: 'Project', icon: 'gantt', help: "The plan's tasks: editable table and Gantt chart." },
  { id: 'tracking', label: 'Tracking', icon: 'target', help: 'Status dashboard: actual progress against planned, S-curve, late phases and tasks that need attention.' },
  { id: 'resources', label: 'People', icon: 'user', help: 'Who works on the plan (also equipment and materials): capacity, rates and workload.' },
  { id: 'calendars', label: 'Calendars', icon: 'calendar', help: 'Working days and hours of the project and of each person: holidays, time off, working hours.' },
  { id: 'compare', label: 'Compare', icon: 'compare', help: 'What changed: the plan against its last save, its baseline, another file or, for a scenario, its base plan. With a summary to copy.' },
  { id: 'risk', label: 'Risk', icon: 'alert', help: "The schedule's weak spots: deadlines, overdue tasks, critical path, overallocation, tasks without links…" },
  { id: 'jira', label: 'Jira', icon: 'ticket', help: "The plan's dates against its Jira tickets': which ones differ and which are past due. Only reads from Jira: the plan's dates do not change." },
  { id: 'mywork', label: 'My work', icon: 'check', help: 'Your tasks across all open plans (overdue, in progress, coming up), with editable progress.' },
  { id: 'team', label: 'My team', icon: 'users', help: "Each person's weekly load across all open plans: who is overallocated and who has room." },
];

interface Props {
  section: Section;
  hasProject: boolean;
  /** the open project is a scenario: the comparison section applies */
  onSelect: (s: Section) => void;
}

export function Sidebar({ section, hasProject, onSelect }: Props) {
  return (
    <nav className="sidebar" aria-label="Sections">
      <Attribution />
      <div className="brand">
        <Logo size={28} />
        <span className="brand-name">Cadence<span>Plan</span></span>
      </div>
      <ul>
        {ITEMS.map((it) => {
          const disabled =
            !hasProject && (it.id === 'project' || it.id === 'tracking' || it.id === 'resources' || it.id === 'calendars' || it.id === 'compare' || it.id === 'risk' || it.id === 'jira');
          return (
            <li key={it.id}>
              <button
                className={`nav-item${section === it.id ? ' active' : ''}`}
                aria-current={section === it.id ? 'page' : undefined}
                disabled={disabled}
                onClick={() => onSelect(it.id)}
                title={
                  disabled
                      ? `${it.help}\nOpen or create a plan to use it.`
                      : it.help
                }
              >
                <Icon name={it.icon} size={17} />
                <span className="nav-label">{it.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Required by the CPAL Exhibit B of the original code: ProjectLibre logo (≥144×31) above
 * the OpenProj logo (≥100×25), top left of every screen next to the file menu, each
 * linking to the original authors. See docs/DECISIONS.md.
 */
function Attribution() {
  return (
    <div className="attribution" aria-label="Scheduling engine: ProjectLibre / OpenProj (CPAL 1.0)">
      <a href="http://www.projectlibre.com" target="_blank" rel="noreferrer" title="ProjectLibre, the updated version of OpenProj">
        <img src="/attribution/projectlibre-logo.png" width={144} height={31} alt="ProjectLibre" />
      </a>
      <a href="http://www.projity.com" target="_blank" rel="noreferrer" title="Powered by OpenProj, an open source solution from Projity">
        <img src="/attribution/openproj_logo.png" width={104} height={26} alt="OpenProj" />
      </a>
    </div>
  );
}
