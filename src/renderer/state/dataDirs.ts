import type { DataDirUse, LoginShellView } from '../../shared/ipc.ts';

export const KEEL_DEFAULT = 'keel default';

export function dataChipText(loginShell: LoginShellView, dataDirs: readonly DataDirUse[]): string {
  if (loginShell.status === 'failed') return 'data ! login shell unread';
  const use = dataDirs.find((candidate) => candidate.name === 'KEEL_DATA_DIR');
  if (!use?.used) return `◇ data: ${KEEL_DEFAULT}`;
  const source = use.dropped === null && (loginShell.values.KEEL_DATA_DIR ?? '') !== '' ? 'login shell' : 'default';
  return `◇ data: ${use.used} (${source})`;
}
