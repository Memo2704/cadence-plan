import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';

export interface AssistantEntry {
  role: 'user' | 'assistant' | 'note';
  text: string;
  /** what this answer added to the proposal */
  changes?: string[];
}

/** The conversation and the proposal it builds (a scenario of the plan, until it is applied or discarded). */
export interface AssistantState {
  session: string | null;
  baseId: string | null;
  baseName: string;
  scenarioId: string | null;
  changes: string[];
  messages: AssistantEntry[];
}

export const emptyAssistant = (messages: AssistantEntry[] = []): AssistantState => ({
  session: null,
  baseId: null,
  baseName: '',
  scenarioId: null,
  changes: [],
  messages,
});

const EXAMPLE =
  'Ej.: tenemos estas 5 tareas refinadas: diseño de la API, endpoints, integración, pruebas y documentación. ' +
  'Asígnalas a Juan, entre el 12 y el 30 de enero, una tras otra, y adapta el plan.';

/**
 * Side panel to ask for plan changes in plain words. The model works on a copy: the panel shows
 * what it proposes, the compare view and the Gantt show the result, and nothing reaches the plan
 * until "Aplicar al plan" (one Ctrl+Z undoes it all).
 */
export function AssistantPanel(props: {
  state: AssistantState;
  target: string | null;
  configured: boolean;
  model: string | null;
  thinking: boolean;
  onSend: (text: string) => Promise<boolean>;
  onAccept: () => void;
  onDiscard: () => void;
  onShowCompare: () => void;
  onShowGantt: () => void;
  onSettings: () => void;
  onClose: () => void;
}) {
  const { state, thinking } = props;
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [state.messages.length, thinking]);

  const send = async () => {
    const t = text.trim();
    if (!t || thinking) return;
    if (await props.onSend(t)) setText('');
  };

  const canSend = !!(state.session || props.target);
  return (
    <aside className="assistant-panel" aria-label="Asistente de planificación">
      <header className="assistant-head">
        <Icon name="sparkle" />
        <strong>Asistente</strong>
        {props.model && <span className="muted small ellipsis">{props.model}</span>}
        <button className="btn icon ghost" onClick={props.onClose} aria-label="Cerrar el asistente" title="Cerrar (la propuesta se conserva)">
          <Icon name="close" />
        </button>
      </header>

      {!props.configured ? (
        <div className="assistant-empty">
          <p>Pide cambios al plan con tus palabras: el asistente los prepara en una copia, ves la comparación y el Gantt, y decides si se aplican.</p>
          <p className="muted small">Necesita un modelo con API compatible con OpenAI: por ejemplo Azure OpenAI de tu empresa, OpenAI u Ollama en tu equipo. GitHub Copilot no sirve con esta conexión (ver Ajustes).</p>
          <button className="btn primary" onClick={props.onSettings}>Configurar el asistente</button>
        </div>
      ) : (
        <>
          <div className="assistant-log" ref={log}>
            {state.messages.length === 0 && (
              <div className="assistant-hint muted small">
                <p>
                  {props.target ? <>Los cambios se prepararán sobre <strong>«{props.target}»</strong>, en una copia.</> : 'Abre un proyecto para empezar.'}
                </p>
                <p>{EXAMPLE}</p>
              </div>
            )}
            {state.messages.map((m, i) => (
              <div key={i} className={`bubble ${m.role}`}>
                <div className="bubble-text">{m.text}</div>
                {m.changes && m.changes.length > 0 && (
                  <ul className="change-list">
                    {m.changes.map((c, j) => <li key={j}>{c}</li>)}
                  </ul>
                )}
              </div>
            ))}
            {thinking && (
              <div className="bubble assistant pending" role="status">
                <span className="spinner" aria-hidden /> Preparando la propuesta…
              </div>
            )}
          </div>

          {state.session && (
            <div className="proposal-card">
              <div className="proposal-title">
                <strong>Propuesta para «{state.baseName}»</strong>
                <span className="muted small">
                  {state.changes.length === 0 ? 'sin cambios todavía' : `${state.changes.length} cambio${state.changes.length > 1 ? 's' : ''}`}
                </span>
              </div>
              {state.changes.length > 0 && (
                <>
                  <details>
                    <summary>Qué cambia</summary>
                    <ol className="change-list">
                      {state.changes.map((c, j) => <li key={j}>{c}</li>)}
                    </ol>
                  </details>
                  <div className="proposal-actions">
                    <button className="btn" onClick={props.onShowCompare}><Icon name="compare" size={14} /> Comparación</button>
                    <button className="btn" onClick={props.onShowGantt}><Icon name="gantt" size={14} /> Gantt</button>
                  </div>
                </>
              )}
              <div className="proposal-actions">
                <button className="btn danger" onClick={props.onDiscard} disabled={thinking}>Descartar</button>
                <button className="btn primary" onClick={props.onAccept} disabled={thinking || state.changes.length === 0}>
                  Aplicar al plan
                </button>
              </div>
            </div>
          )}

          <form
            className="assistant-input"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={state.session ? 'Pide un ajuste a la propuesta…' : 'Qué quieres cambiar en el plan…'}
              rows={3}
              disabled={!canSend}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="btn primary icon" type="submit" disabled={!canSend || thinking || !text.trim()} aria-label="Enviar" title="Enviar (Enter)">
              <Icon name="send" />
            </button>
          </form>
          <p className="muted tiny assistant-foot">Se envían al modelo los datos de este plan. Nada cambia hasta que aplicas la propuesta.</p>
        </>
      )}
    </aside>
  );
}
