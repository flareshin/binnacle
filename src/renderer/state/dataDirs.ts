import type { DataDirName, DataDirUse, DataDirValues, LoginShellView } from '../../shared/ipc.ts';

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

export function dataDirSource(values: DataDirValues, use: DataDirUse): 'login shell' | 'default' {
  return use.dropped === null && (values[use.name] ?? '') !== '' ? 'login shell' : 'default';
}

export function dataDirsHeading(loginShell: LoginShellView): string {
  return `Data directories · login shell ${loginShell.shell}${loginShell.status === 'read' ? ` (${loginShell.startupFiles})` : ''}`;
}
