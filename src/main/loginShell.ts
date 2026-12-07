import { execFile } from 'node:child_process';
import { DATA_DIR_NAMES, type DataDirName, type DataDirValues, type LoginShellView } from '../shared/ipc.ts';

export const SUPPORTED_LOGIN_SHELLS = ['/bin/zsh', '/bin/bash', '/bin/sh', '/opt/homebrew/bin/zsh', '/opt/homebrew/bin/bash'] as const;
export const LOGIN_SHELL_TIMEOUT_MS = 10_000;

const BEGIN_MARK = '__BINNACLE_ENV_BEGIN__';
const END_MARK = '__BINNACLE_ENV_END__';

export const LOGIN_SHELL_PRINT_SCRIPT = [
  `printf '%s\\000' '${BEGIN_MARK}'`,
  ...DATA_DIR_NAMES.map((name) => `if [ -n "\${${name}+x}" ]; then printf '%s=%s\\000' '${name}' "\$${name}"; fi`),
  `printf '%s\\000' '${END_MARK}'`,
].join('\n');

export type ShellRunner = (shell: string, args: readonly string[], timeoutMs: number) => Promise<string>;

const STARTUP_MODES = [
  { startupFiles: 'login and interactive', flags: ['-l', '-i'] },
  { startupFiles: 'login only', flags: ['-l'] },
] as const;

export async function readLoginShellValues(shell: string, run: ShellRunner): Promise<LoginShellView> {
  if (!(SUPPORTED_LOGIN_SHELLS as readonly string[]).includes(shell)) {
    return { status: 'failed', shell, error: `unsupported login shell ${shell}` };
  }
  let lastError = '';
  for (const { startupFiles, flags } of STARTUP_MODES) {
    try {
      const values = parseLoginShellOutput(await run(shell, [...flags, '-c', LOGIN_SHELL_PRINT_SCRIPT], LOGIN_SHELL_TIMEOUT_MS));
      if (values !== null) return { status: 'read', shell, startupFiles, values };
      lastError = 'login shell output had no value block';
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { status: 'failed', shell, error: lastError };
}

export function execShellRunner(env: Readonly<Record<string, string>>): ShellRunner {
  return (shell, args, timeoutMs) =>
    new Promise((resolve, reject) => {
      const child = execFile(shell, [...args], { env, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout));
      });
      child.stdin?.end();
    });
}

export function parseLoginShellOutput(stdout: string): DataDirValues | null {
  const records = stdout.split('\0');
  const begin = records.findIndex((record) => record.endsWith(BEGIN_MARK));
  if (begin === -1) return null;
  const end = records.indexOf(END_MARK, begin + 1);
  if (end === -1) return null;
  const values: DataDirValues = {};
  for (const record of records.slice(begin + 1, end)) {
    const separator = record.indexOf('=');
    const name = record.slice(0, separator);
    if (separator === -1 || !isDataDirName(name)) return null;
    values[name] = record.slice(separator + 1);
  }
  return values;
}

function isDataDirName(name: string): name is DataDirName {
  return (DATA_DIR_NAMES as readonly string[]).includes(name);
}
