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
  'E.g.: we have these 5 refined tasks: API design, endpoints, integration, testing and docs. ' +
  'Assign them to Ana, between 12 and 30 January, one after the other, and adjust the plan.';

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
    <aside className="assistant-panel" aria-label="Planning assistant">
      <header className="assistant-head">
        <Icon name="sparkle" />
        <strong>Assistant</strong>
        {props.model && <span className="muted small ellipsis">{props.model}</span>}
        <button className="btn icon ghost" onClick={props.onClose} aria-label="Close the assistant" title="Close (the proposal is kept)">
          <Icon name="close" />
        </button>
      </header>

      {!props.configured ? (
        <div className="assistant-empty">
          <p>Ask for changes to the plan in your own words: the assistant prepares them in a copy, you see the comparison and the Gantt, and you decide whether to apply them.</p>
          <p className="muted small">It needs a model: your GitHub Copilot licence, or an OpenAI-compatible service (your company's Azure OpenAI, OpenAI, or Ollama on your computer).</p>
          <button className="btn primary" onClick={props.onSettings}>Set up the assistant</button>
        </div>
      ) : (
        <>
          <div className="assistant-log" ref={log}>
            {state.messages.length === 0 && (
              <div className="assistant-hint muted small">
                <p>
                  {props.target ? <>Changes will be prepared on <strong>«{props.target}»</strong>, in a copy.</> : 'Open a plan to start.'}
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
                <span className="spinner" aria-hidden /> Preparing the proposal…
              </div>
            )}
          </div>

          {state.session && (
            <div className="proposal-card">
              <div className="proposal-title">
                <strong>Proposal for «{state.baseName}»</strong>
                <span className="muted small">
                  {state.changes.length === 0 ? 'no changes yet' : `${state.changes.length} change${state.changes.length > 1 ? 's' : ''}`}
                </span>
              </div>
              {state.changes.length > 0 && (
                <>
                  <details>
                    <summary>What changes</summary>
                    <ol className="change-list">
                      {state.changes.map((c, j) => <li key={j}>{c}</li>)}
                    </ol>
                  </details>
                  <div className="proposal-actions">
                    <button className="btn" onClick={props.onShowCompare}><Icon name="compare" size={14} /> Comparison</button>
                    <button className="btn" onClick={props.onShowGantt}><Icon name="gantt" size={14} /> Gantt</button>
                  </div>
                </>
              )}
              <div className="proposal-actions">
                <button className="btn danger" onClick={props.onDiscard} disabled={thinking}>Discard</button>
                <button className="btn primary" onClick={props.onAccept} disabled={thinking || state.changes.length === 0}>
                  Apply to the plan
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
              placeholder={state.session ? 'Ask for a tweak to the proposal…' : 'What do you want to change in the plan…'}
              rows={3}
              disabled={!canSend}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="btn primary icon" type="submit" disabled={!canSend || thinking || !text.trim()} aria-label="Send" title="Send (Enter)">
              <Icon name="send" />
            </button>
          </form>
          <p className="muted tiny assistant-foot">This plan's data is sent to the model. Nothing changes until you apply the proposal.</p>
        </>
      )}
    </aside>
  );
}
