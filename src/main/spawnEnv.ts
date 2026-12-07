import path from 'node:path';
import { DATA_DIR_NAMES, type DataDirName, type DataDirUse, type DataDirValues } from '../shared/ipc.ts';

export const PINNED_NODE_DIR = '/opt/homebrew/bin';
export const SYSTEM_PATH_DIRS = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'] as const;
export const SPAWN_TERM = 'xterm-256color';
export const SPAWN_LANG = 'en_US.UTF-8';
export const DEFAULT_SHELL = '/bin/zsh';
export const KEEL_DATA_DIR_DEFAULT = '.claude';
export const KEEL_OVERLAY_DIR_DEFAULT = 'git/keel-overlay';

export const ALLOWED_ENV_NAMES = [
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TERM',
  'LANG',
  'PATH',
  ...DATA_DIR_NAMES,
] as const;

export interface HostIdentity {
  home: string;
  user: string;
  shell: string;
  tmpdir: string;
}

export type SpawnEnv = Readonly<Record<string, string>>;

export function buildSpawnEnv(host: HostIdentity, dataDirs: DataDirValues, binaryDirs: readonly string[]): SpawnEnv {
  const env: Record<string, string> = {
    HOME: host.home,
    USER: host.user,
    LOGNAME: host.user,
    SHELL: host.shell,
    TMPDIR: host.tmpdir,
    TERM: SPAWN_TERM,
    LANG: SPAWN_LANG,
    PATH: buildSearchPath(binaryDirs),
  };
  for (const { name, used } of resolveDataDirs(host.home, dataDirs)) {
    if (used !== null) env[name] = used;
  }
  return Object.freeze(env);
}

export function resolveDataDirs(home: string, dataDirs: DataDirValues): DataDirUse[] {
  return DATA_DIR_NAMES.map((name) => {
    const configured = dataDirs[name];
    const expanded = configured === undefined ? '' : expandHome(configured, home);
    if (path.isAbsolute(expanded)) return { name, used: expanded, dropped: null };
    return { name, used: defaultDataDir(name, home), dropped: configured ? configured : null };
  });
}

function expandHome(value: string, home: string): string {
  if (value !== '~' && !value.startsWith('~/')) return value;
  return path.join(home, value.slice(1));
}

function defaultDataDir(name: DataDirName, home: string): string | null {
  if (name === 'KEEL_DATA_DIR') return path.join(home, KEEL_DATA_DIR_DEFAULT);
  if (name === 'KEEL_OVERLAY_DIR') return path.join(home, KEEL_OVERLAY_DIR_DEFAULT);
  return null;
}

export function buildSearchPath(binaryDirs: readonly string[]): string {
  return [...new Set([...binaryDirs, PINNED_NODE_DIR, ...SYSTEM_PATH_DIRS])].join(':');
}

export function hostIdentityFrom(
  processEnv: Readonly<Record<string, string | undefined>>,
  fallback: { home: string; user: string; tmpdir: string },
): HostIdentity {
  return {
    home: processEnv.HOME || fallback.home,
    user: processEnv.USER || fallback.user,
    shell: processEnv.SHELL || DEFAULT_SHELL,
    tmpdir: processEnv.TMPDIR || fallback.tmpdir,
  };
}
