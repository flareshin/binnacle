import type { SessionKind } from '../../shared/ipc.ts';
import type { NamedMenuCommand } from '../../shared/menu.ts';

const ARIA_KEY_NAMES: Record<string, string> = { CmdOrCtrl: 'Meta', Alt: 'Alt', Shift: 'Shift', Up: 'ArrowUp', Down: 'ArrowDown' };

export function ariaKeyShortcuts(accelerator: string | null): string | undefined {
  if (accelerator === null) return undefined;
  return accelerator
    .split('+')
    .map((key) => ARIA_KEY_NAMES[key] ?? key)
    .join('+');
}

export const NEW_SESSION_KINDS: readonly SessionKind[] = ['terminal', 'chat'];

export const NEW_SESSION_COMMANDS = {terminal: 'new-session', chat: 'new-chat' } as const satisfies Record<SessionKind, NamedMenuCommand>;
