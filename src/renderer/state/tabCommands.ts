import { MENU_COMMANDS, tabIndexOf, type MenuCommand } from '../../shared/menu.ts';

const GUARDED_COMMANDS: ReadonlySet<MenuCommand> = new Set<MenuCommand>(['close-tab', 'remove-worktree', 'remove-project', 'next-tab', 'previous-tab', 'new-session', 'new-chat', 'new-shell', 'new-codex-chat', 'next-worktree', 'previous-worktree', 'next-session-needing-you', 'find-in-chat', 'toggle-diff', 'toggle-gate-panel', 'show-overview', 'show-gate', 'show-delivery', 'show-artifacts', 'focus-terminal', ...MENU_COMMANDS.filter((command) => tabIndexOf(command) !== null)]);
const MODAL_DIALOG_SELECTOR = 'dialog:modal';

export interface OpenOverlays {
  appSheet: boolean;
  palette: boolean;
  preferences: boolean;
  keelSetup: boolean;
  dataDirs: boolean;
  pluginDirs: boolean;
  credentialHelper: boolean;
  overview: boolean;
  modalDialog: boolean;
}

export const NO_OVERLAYS: OpenOverlays = { appSheet: false, palette: false, preferences: false, keelSetup: false, dataDirs: false, pluginDirs: false, credentialHelper: false, overview: false, modalDialog: false };

export function tabCommandRuns(command: MenuCommand, open: OpenOverlays, fromPalette = false): boolean {
  if (!GUARDED_COMMANDS.has(command)) return true;
  return !overlayOpen(open, fromPalette);
}

export function overlayOpen(open: OpenOverlays, besidesPalette: boolean): boolean {
  return Object.entries(open).some(([overlay, isOpen]) => isOpen && !(besidesPalette && overlay === 'palette'));
}

export function modalDialogOpen(page: Pick<Document, 'querySelector'>): boolean {
  return page.querySelector(MODAL_DIALOG_SELECTOR) !== null;
}

export type CloseTabTarget = 'overlay-panel' | 'tab' | null;

export function closeTabTarget(overlayPanelDrawn: boolean, activeSessionId: string | null): CloseTabTarget {
  if (overlayPanelDrawn) return 'overlay-panel';
  return activeSessionId === null ? null : 'tab';
}
