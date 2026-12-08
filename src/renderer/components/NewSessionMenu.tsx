import { useEffect, useId, useRef } from 'react';
import type { SessionKind } from '../../shared/ipc.ts';
import { describedTip, tip } from './Tooltip.tsx';

const MENU_NAME = 'New session';

interface NewSessionMenuProps {
  allowed: boolean;
  refusedReason: string;
  onCreate: (kind: SessionKind) => void;
  closeSignal: number;
}

export function NewSessionMenu({ allowed, refusedReason, onCreate, closeSignal }: NewSessionMenuProps) {
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menuRef.current?.hidePopover?.();
  }, [closeSignal]);
  const createFromMenu = (kind: SessionKind) => {
    menuRef.current?.hidePopover?.();
    onCreate(kind);
  };

  return (
    <>
      <button type="button" className="new-tab-btn" disabled={!allowed} {...(allowed ? tip(MENU_NAME) : describedTip(refusedReason))} aria-label={MENU_NAME} popoverTarget={menuId}>
        +
      </button>
      <div id={menuId} ref={menuRef} popover="auto" className="new-session-menu" role="menu" aria-label={MENU_NAME}>
        <button type="button" role="menuitem" aria-label="New Agent Terminal" disabled={!allowed} onClick={() => createFromMenu('terminal')}>
          <span className="tab-kind" aria-hidden="true">&gt;_</span> New Agent Terminal
        </button>
        <button type="button" role="menuitem" aria-label="New Chat" disabled={!allowed} onClick={() => createFromMenu('chat')}>
          <span className="tab-kind tab-kind-chat" aria-hidden="true">💬</span> New Chat
        </button>
      </div>
    </>
  );
}
