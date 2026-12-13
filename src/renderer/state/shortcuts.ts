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

export const NEW_SESSION_KINDS: readonly SessionKind[] = ['terminal', 'chat', 'shell', 'codex'];

export const NEW_SESSION_COMMANDS = { terminal: 'new-session', chat: 'new-chat', shell: 'new-shell', codex: 'new-codex-chat' } as const satisfies Record<SessionKind, NamedMenuCommand>;

export const SESSION_KIND_GLYPHS: Record<SessionKind, string> = { terminal: '>_', chat: '💬', shell: '$', codex: '◇' };

export const SHELL_UNCHECKED_TIP = 'Your shell: keel does not check what is typed here';
