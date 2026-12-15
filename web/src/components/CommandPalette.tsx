import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../icons';

export interface Command {
  id: string;
  label: string;
  group: 'Actions' | 'Go to' | 'Tasks' | 'People';
  icon?: IconName;
  /** shown on the right: a shortcut, a date, an id */
  hint?: string;
  /** other words that find it («undo» → «Ctrl+Z») */
  keywords?: string;
  run: () => void;
}

const GROUPS: Command['group'][] = ['Actions', 'Go to', 'Tasks', 'People'];
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Every word of the query must appear; a label that starts with the query ranks first. */
function score(c: Command, words: string[], query: string) {
  if (!words.length) return 1;
  const label = fold(c.label);
  const text = `${label} ${fold(c.keywords ?? '')} ${fold(c.hint ?? '')}`;
  if (!words.every((w) => text.includes(w))) return 0;
  return label.startsWith(query) ? 3 : words.every((w) => label.includes(w)) ? 2 : 1;
}

/**
 * Ctrl+K (D-53): jump to a section, a task or a person, or run an action, from the keyboard.
 * Arrows move, Enter runs, Esc closes.
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const q = fold(query.trim());
    const words = q.split(/\s+/).filter(Boolean);
    const scored = commands.map((c) => ({ c, s: score(c, words, q) })).filter((x) => x.s > 0);
    // with no query, tasks and people would bury the actions: show them only when searching
    const shown = words.length ? scored : scored.filter((x) => x.c.group === 'Actions' || x.c.group === 'Go to');
    const out: Command[] = [];
    for (const g of GROUPS)
      out.push(...shown.filter((x) => x.c.group === g).sort((a, b) => b.s - a.s).slice(0, g === 'Tasks' ? 12 : 8).map((x) => x.c));
    return out;
  }, [commands, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const runAt = (i: number) => {
    const c = results[i];
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div className="overlay palette-overlay" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Icon name="search" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tasks, people, sections and actions…"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `palette-${results[active].id}` : undefined}
            aria-label="Search tasks, people, sections and actions"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setActive((a) => Math.min(results.length - 1, a + 1));
              else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
              else if (e.key === 'Enter') runAt(active);
              else if (e.key === 'Escape') onClose();
              else return;
              e.preventDefault();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul id="palette-list" className="palette-list" role="listbox" ref={listRef}>
          {results.length === 0 && <li className="palette-empty">Nothing matches «{query}».</li>}
          {results.map((c, i) => (
            <li key={c.id} role="presentation">
              {(i === 0 || results[i - 1].group !== c.group) && <div className="palette-group" role="presentation">{c.group}</div>}
              <div
                id={`palette-${c.id}`}
                role="option"
                aria-selected={i === active}
                className={`palette-item${i === active ? ' active' : ''}`}
                onMouseMove={() => setActive(i)}
                onClick={() => runAt(i)}
              >
                <Icon name={c.icon ?? (c.group === 'Tasks' ? 'gantt' : c.group === 'People' ? 'user' : 'right')} size={15} />
                <span className="ellipsis">{c.label}</span>
                {c.hint && <span className="palette-hint">{c.hint}</span>}
              </div>
            </li>
          ))}
        </ul>
        <div className="palette-foot muted small">
          <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>
          <span><kbd>Enter</kbd> open</span>
          <span><kbd>Ctrl</kbd> <kbd>K</kbd> anywhere</span>
        </div>
      </div>
    </div>
  );
}
