import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isImeKey } from '../chat/chatView.ts';
import { shownEntries, steppedIndex, type PaletteEntry, type PaletteScope } from '../state/palette.ts';

const scopes = [
  { id: 'all', label: 'All' },
  { id: 'worktree', label: 'Worktrees' },
  { id: 'session', label: 'Tabs' },
] as const;

interface CommandPaletteProps {
  entries: readonly PaletteEntry[];
  needingYou: readonly PaletteEntry[];
  onRun: (entry: PaletteEntry) => void;
  onClose: () => void;
}

export function CommandPalette({ entries, needingYou, onRun, onClose }: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [scope, setScope] = useState<PaletteScope>('all');
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const shown = useMemo(() => shownEntries(entries, needingYou, query, scope), [entries, needingYou, query, scope]);
  const active = shown[Math.min(activeIndex, shown.length - 1)];

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    dialogRef.current?.close();
    onRun(entry);
  };

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Command palette"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current.close();
      }}
    >
      <div className="palette-field">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          className="palette-input"
          aria-label="Command"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={active ? `${listId}-${active.id}` : undefined}
          placeholder={scope === 'all' ? 'Type a command, worktree or tab' : scope === 'worktree' ? 'Find a worktree' : 'Find a tab'}
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (isImeKey({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((current) => steppedIndex(Math.min(current, shown.length - 1), shown.length, event.key === 'ArrowDown' ? 1 : -1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (!event.repeat) run(active);
            }
          }}
        />
      </div>
      <div className="palette-scopes" role="group" aria-label="Search in">
        {scopes.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={scope === id}
            onClick={() => {
              setScope(id);
              setActiveIndex(0);
              inputRef.current?.focus();
            }}
          >
            {label}
          </button>
        ))}
        <span role="status">{shown.length} {shown.length === 1 ? 'result' : 'results'}</span>
      </div>
      <ul ref={listRef} id={listId} role="listbox" aria-label="Commands" className="palette-list">
        {shown.map((entry) => (
          <li key={entry.id} id={`${listId}-${entry.id}`} role="option" aria-selected={entry === active} className="palette-option" onClick={() => run(entry)}>
            <span className="palette-icon" data-icon={paletteIcon(entry)} aria-hidden="true" />
            <EntryLabel entry={entry} />
            {entry.hint !== '' && <kbd className="palette-hint">{entry.hint}</kbd>}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="palette-empty">No results. Try another search or change the filter.</p>}
      <div className="palette-keys">
        <span>↑ ↓ Navigate</span>
        <span>↵ {scope === 'all' ? 'Run' : 'Go to'}</span>
        <span>Esc Close</span>
      </div>
    </dialog>
  );
}

function paletteIcon({ action, sessionKind }: PaletteEntry): string | undefined {
  return action.kind === 'worktree' ? 'worktree' : sessionKind;
}

function EntryLabel({ entry }: { entry: PaletteEntry }) {
  return (
    <span>
      {entry.verb !== undefined && <span className="palette-verb">{entry.verb}</span>}
      {entry.label}
    </span>
  );
}
