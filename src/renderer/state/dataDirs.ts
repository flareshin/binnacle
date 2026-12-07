import type { DataDirUse, LoginShellView } from '../../shared/ipc.ts';

export const KEEL_DEFAULT = 'keel default';

export function dataChipText(loginShell: LoginShellView, dataDirs: readonly DataDirUse[]): string {
  if (loginShell.status === 'failed') return 'data ! login shell unread';
  const used = dataDirs.find((use) => use.name === 'KEEL_DATA_DIR')?.used ?? KEEL_DEFAULT;
  return `◇ data: ${used} (login shell)`;
}
