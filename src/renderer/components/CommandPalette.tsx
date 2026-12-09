import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isImeKey } from '../chat/chatView.ts';
import { shownEntries, steppedIndex, type PaletteEntry } from '../state/palette.ts';

interface CommandPaletteProps {
  entries: readonly PaletteEntry[];
  needingYou: readonly PaletteEntry[];
  onRun: (entry: PaletteEntry) => void;
  onClose: () => void;
}

export function CommandPalette({ entries, needingYou, onRun, onClose }: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const shown = useMemo(() => shownEntries(entries, needingYou, query), [entries, needingYou, query]);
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
      <input
        type="text"
        role="combobox"
        className="palette-input"
        aria-label="Command"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={active ? `${listId}-${active.id}` : undefined}
        placeholder="Type a command, worktree or tab"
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
            run(active);
          }
        }}
      />
      <ul ref={listRef} id={listId} role="listbox" aria-label="Commands" className="palette-list">
        {shown.map((entry) => (
          <li key={entry.id} id={`${listId}-${entry.id}`} role="option" aria-selected={entry === active} className="palette-option" onClick={() => run(entry)}>
            <span>{entry.label}</span>
            {entry.hint !== '' && <kbd className="palette-hint">{entry.hint}</kbd>}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="palette-empty">No command matches</p>}
    </dialog>
  );
}
