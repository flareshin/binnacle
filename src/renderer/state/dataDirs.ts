import type { DataDirName, DataDirUse, LoginShellView } from '../../shared/ipc.ts';

export const KEEL_DEFAULT = 'keel default';

export const DATA_DIR_PURPOSE: Record<DataDirName, string> = {
  KEEL_DATA_DIR: "keel's own logs and records",
  KEEL_OVERLAY_DIR: "keel's owner overlay, including its registry of gated repos",
  CLAUDE_CONFIG_DIR: "Claude Code's settings and saved sessions",
};

const CLAUDE_CONFIG_FALLBACK = 'Claude Code uses ~/.claude';

export function unsetDataDirText(name: DataDirName, dropped: string | null = null): string {
  if (name !== 'CLAUDE_CONFIG_DIR') return KEEL_DEFAULT;
  return `${dropped === null ? 'not set' : 'not used'}: ${CLAUDE_CONFIG_FALLBACK}`;
}

export function dataChipText(loginShell: LoginShellView, dataDirs: readonly DataDirUse[]): string {
  if (loginShell.status === 'failed') return 'data ! login shell unread';
  const use = dataDirs.find((candidate) => candidate.name === 'KEEL_DATA_DIR');
  if (!use?.used) return `◇ data: ${KEEL_DEFAULT}`;
  const source = use.dropped === null && (loginShell.values.KEEL_DATA_DIR ?? '') !== '' ? 'login shell' : 'default';
  return `◇ data: ${use.used} (${source})`;
}
