export type Section = 'portfolio' | 'project' | 'resources' | 'calendars' | 'risk' | 'mywork' | 'team';

const ITEMS: { id: Section; label: string; icon: string }[] = [
  { id: 'portfolio', label: 'Cartera', icon: 'M3 5h14v10H3zM7 5V3h6v2' },
  { id: 'project', label: 'Proyecto', icon: 'M3 4h9M5 8h10M7 12h8M4 16h6' },
  { id: 'resources', label: 'Recursos', icon: 'M10 9a3 3 0 100-6 3 3 0 000 6zM4 17c0-3 3-5 6-5s6 2 6 5' },
  { id: 'calendars', label: 'Calendarios', icon: 'M3 5h14v12H3zM3 9h14M7 3v4M13 3v4' },
  { id: 'risk', label: 'Riesgo', icon: 'M10 3l8 14H2zM10 8v4M10 14v1' },
  { id: 'mywork', label: 'Mi trabajo', icon: 'M4 10l4 4 8-8' },
  { id: 'team', label: 'Mi equipo', icon: 'M7 9a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM14 9a2 2 0 100-4M2 16c0-2.5 2.2-4 5-4s5 1.5 5 4M14 12c2 0 4 1.2 4 3.5' },
];

interface Props {
  section: Section;
  hasProject: boolean;
  onSelect: (s: Section) => void;
}

export function Sidebar({ section, hasProject, onSelect }: Props) {
  return (
    <nav className="sidebar" aria-label="Secciones">
      <Attribution />
      <div className="brand">
        <svg viewBox="0 0 20 20" width="22" height="22" aria-hidden>
          <rect x="2" y="4" width="11" height="4" rx="2" className="brand-a" />
          <rect x="7" y="12" width="11" height="4" rx="2" className="brand-b" />
        </svg>
        <span>Cadence Plan</span>
      </div>
      <ul>
        {ITEMS.map((it) => {
          const disabled = !hasProject && (it.id === 'project' || it.id === 'resources' || it.id === 'calendars');
          return (
            <li key={it.id}>
              <button
                className={`nav-item${section === it.id ? ' active' : ''}`}
                aria-current={section === it.id ? 'page' : undefined}
                disabled={disabled}
                onClick={() => onSelect(it.id)}
                title={it.label}
              >
                <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
                  <path d={it.icon} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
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
    <div className="attribution" aria-label="Atribución del motor original">
      <a href="http://www.projectlibre.com" target="_blank" rel="noreferrer" title="ProjectLibre, the updated version of OpenProj">
        <img src="/attribution/projectlibre-logo.png" width={144} height={31} alt="ProjectLibre" />
      </a>
      <a href="http://www.projity.com" target="_blank" rel="noreferrer" title="Powered by OpenProj, an open source solution from Projity">
        <img src="/attribution/openproj_logo.png" width={104} height={26} alt="OpenProj" />
      </a>
      <small>Motor de planificación: ProjectLibre / OpenProj (CPAL 1.0)</small>
    </div>
  );
}
