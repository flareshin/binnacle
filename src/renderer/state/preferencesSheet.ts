import { isThemeChoice, type MenuCommand } from '../../shared/menu.ts';
import { isEditorChoice, isTerminalFontFamily, type PreferencesPatch } from '../../shared/preferences.ts';

export type RequestedSheet = 'keel-setup' | 'preferences';

export function sheetRequestedBy(command: MenuCommand): RequestedSheet | null {
  if (command === 'open-keel-setup') return 'keel-setup';
  if (command === 'open-preferences') return 'preferences';
  return null;
}

export interface PreferencesSheetGate {
  requested: boolean;
  dataDirsConfirmed: boolean;
  anotherSheetOpen: boolean;
}

export function preferencesSheetOpen({ requested, dataDirsConfirmed, anotherSheetOpen }: PreferencesSheetGate): boolean {
  return requested && dataDirsConfirmed && !anotherSheetOpen;
}

export type SelectField = 'theme' | 'editor' | 'terminalFontSize' | 'terminalScrollback';

export function selectPatch(field: SelectField, optionValue: string): PreferencesPatch | null {
  if (field === 'theme') return isThemeChoice(optionValue) ? { theme: optionValue } : null;
  if (field === 'editor') return isEditorChoice(optionValue) ? { editor: optionValue } : null;
  return { [field]: Number(optionValue) };
}

export type FontFamilyCommit = { kind: 'save'; family: string } | { kind: 'unchanged' } | { kind: 'rejected' };

export function fontFamilyCommit(draft: string, current: string): FontFamilyCommit {
  const entered = draft.trim();
  if (!isTerminalFontFamily(entered)) return { kind: 'rejected' };
  return entered === current ? { kind: 'unchanged' } : { kind: 'save', family: entered };
}

export function savedFontButtonLabel(savedFamily: string): string {
  return `Use ${savedFamily}`;
}
