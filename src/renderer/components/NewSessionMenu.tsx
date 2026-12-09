import { useEffect, useId, useRef } from 'react';
import type { SessionKind } from '../../shared/ipc.ts';
import { MENU_ITEMS, shortcutText } from '../../shared/menu.ts';
import { menuKeyAction, moveRovingFocus } from '../state/rovingFocus.ts';
import { ariaKeyShortcuts, NEW_SESSION_COMMANDS, NEW_SESSION_KINDS, SESSION_KIND_GLYPHS, SHELL_UNCHECKED_TIP } from '../state/shortcuts.ts';
import { describedTip, tip } from './Tooltip.tsx';

const MENU_NAME = 'New session';
const MENU_ITEM_SELECTOR = '[role="menuitem"]';

interface NewSessionMenuProps {
  allowed: boolean;
  refusedReason: string;
  pendingNote: string | null;
  onCreate: (kind: SessionKind) => void;
  closeSignal: number;
}

export function NewSessionMenu({ allowed, refusedReason, pendingNote, onCreate, closeSignal }: NewSessionMenuProps) {
  const menuId = useId();
  const noteId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    menuRef.current?.hidePopover?.();
  }, [closeSignal]);
  const createFromMenu = (kind: SessionKind) => {
    menuRef.current?.hidePopover?.();
    onCreate(kind);
  };
  const focusFirstItem = () => menuRef.current?.querySelector<HTMLElement>(`${MENU_ITEM_SELECTOR}:not(:disabled)`)?.focus();
  const closeToButton = () => {
    menuRef.current?.hidePopover?.();
    buttonRef.current?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="new-tab-btn"
        disabled={!allowed}
        {...(allowed ? tip(MENU_NAME) : describedTip(refusedReason))}
        aria-label={MENU_NAME}
        aria-haspopup="menu"
        popoverTarget={menuId}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          if (menuRef.current?.matches(':popover-open')) focusFirstItem();
          else event.currentTarget.click();
        }}
      >
        +
      </button>
      <div
        id={menuId}
        ref={menuRef}
        popover="auto"
        className="new-session-menu"
        onToggle={(event) => {
          if (event.newState === 'open' && buttonRef.current?.matches(':focus-visible')) focusFirstItem();
        }}
        onKeyDown={(event) => {
          const action = menuKeyAction(event.key);
          if (action === 'close-to-button') {
            event.preventDefault();
            closeToButton();
            return;
          }
          if (action === 'close') {
            menuRef.current?.hidePopover?.();
            return;
          }
          moveRovingFocus(event, MENU_ITEM_SELECTOR, 'vertical');
        }}
      >
        {pendingNote !== null && (
          <p id={noteId} className="menu-note">
            {pendingNote}
          </p>
        )}
        <div className="new-session-items" role="menu" aria-label={MENU_NAME} aria-describedby={pendingNote === null ? undefined : noteId}>
          {NEW_SESSION_KINDS.map((kind) => {
            const item = MENU_ITEMS[NEW_SESSION_COMMANDS[kind]];
            return (
              <button key={kind} type="button" role="menuitem" aria-label={item.label} aria-keyshortcuts={ariaKeyShortcuts(item.accelerator)} tabIndex={-1} disabled={!allowed} {...(kind === 'shell' ? describedTip(SHELL_UNCHECKED_TIP) : {})} onClick={() => createFromMenu(kind)}>
                <span className={kind === 'chat' ? 'tab-kind tab-kind-chat' : 'tab-kind'} aria-hidden="true">{SESSION_KIND_GLYPHS[kind]}</span>
                <span className="menu-item-label">{item.label}</span>
                <kbd className="shortcut-hint" aria-hidden="true">
                  {shortcutText(item.accelerator)}
                </kbd>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
