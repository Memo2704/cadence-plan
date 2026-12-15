import { Icon, type IconName } from '../icons';

export type Section = 'portfolio' | 'project' | 'tracking' | 'resources' | 'calendars' | 'compare' | 'risk' | 'jira' | 'mywork' | 'team';

const ITEMS: { id: Section; label: string; icon: IconName; help: string }[] = [
  { id: 'portfolio', label: 'Cartera', icon: 'folder', help: 'Abrir, crear o subir proyectos (.pod, .mpp, .xml) y recuperar trabajo sin guardar.' },
  { id: 'project', label: 'Proyecto', icon: 'gantt', help: 'Las tareas del plan: tabla editable y diagrama de Gantt.' },
  { id: 'tracking', label: 'Seguimiento', icon: 'target', help: 'Panel de estado: avance real frente al previsto, curva S, fases retrasadas y tareas que requieren atención.' },
  { id: 'resources', label: 'Recursos', icon: 'user', help: 'Personas, equipos y materiales del plan: capacidad, tarifas y carga de trabajo.' },
  { id: 'calendars', label: 'Calendarios', icon: 'calendar', help: 'Días y horas laborables del proyecto y de cada recurso: festivos, vacaciones, jornadas.' },
  { id: 'compare', label: 'Comparar', icon: 'compare', help: 'Diferencias entre un escenario y su plan base: fin, costo, trabajo y tareas que cambian.' },
  { id: 'risk', label: 'Riesgo', icon: 'alert', help: 'Puntos débiles del cronograma: fechas límite, tareas vencidas, ruta crítica, sobreasignación, tareas sin vínculos…' },
  { id: 'jira', label: 'Jira', icon: 'ticket', help: 'Fechas del plan frente a las de sus tickets de Jira: cuáles no coinciden y en cuáles ya pasaron días. Solo lee de Jira: no cambia las fechas del plan.' },
  { id: 'mywork', label: 'Mi trabajo', icon: 'check', help: 'Tus tareas en todos los proyectos abiertos (vencidas, en curso, próximas), con el avance editable.' },
  { id: 'team', label: 'Mi equipo', icon: 'users', help: 'Carga semanal de cada persona sumando todos los proyectos abiertos: quién está sobreasignado y quién tiene hueco.' },
];

interface Props {
  section: Section;
  hasProject: boolean;
  /** the open project is a scenario: the comparison section applies */
  isScenario: boolean;
  onSelect: (s: Section) => void;
}

export function Sidebar({ section, hasProject, isScenario, onSelect }: Props) {
  return (
    <nav className="sidebar" aria-label="Secciones">
      <Attribution />
      <div className="brand">
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden>
          <rect x="2" y="4" width="11" height="4" rx="2" className="brand-a" />
          <rect x="7" y="12" width="11" height="4" rx="2" className="brand-b" />
        </svg>
        <span>Cadence Plan</span>
      </div>
      <ul>
        {ITEMS.map((it) => {
          const disabled =
            (!hasProject && (it.id === 'project' || it.id === 'tracking' || it.id === 'resources' || it.id === 'calendars' || it.id === 'risk' || it.id === 'jira')) || (it.id === 'compare' && !isScenario);
          return (
            <li key={it.id}>
              <button
                className={`nav-item${section === it.id ? ' active' : ''}`}
                aria-current={section === it.id ? 'page' : undefined}
                disabled={disabled}
                onClick={() => onSelect(it.id)}
                title={
                  it.id === 'compare' && !isScenario
                    ? `${it.help}\nPrimero crea un escenario: Archivo → Nuevo escenario…`
                    : disabled
                      ? `${it.help}\nAbre o crea un proyecto para usarlo.`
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
