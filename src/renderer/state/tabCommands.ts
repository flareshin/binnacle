import type { MenuCommand } from '../../shared/menu.ts';

const TAB_COMMANDS: ReadonlySet<MenuCommand> = new Set<MenuCommand>(['close-tab', 'next-tab', 'previous-tab']);
const MODAL_DIALOG_SELECTOR = 'dialog:modal';

export interface OpenOverlays {
  appSheet: boolean;
  palette: boolean;
  preferences: boolean;
  keelSetup: boolean;
  dataDirs: boolean;
  pluginDirs: boolean;
  credentialHelper: boolean;
  modalDialog: boolean;
}

export function tabCommandRuns(command: MenuCommand, open: OpenOverlays): boolean {
  if (!TAB_COMMANDS.has(command)) return true;
  return !Object.values(open).some(Boolean);
}

export function modalDialogOpen(page: Pick<Document, 'querySelector'>): boolean {
  return page.querySelector(MODAL_DIALOG_SELECTOR) !== null;
}
