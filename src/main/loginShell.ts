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

export async function readLoginShellValues(shell: string, run: ShellRunner): Promise<LoginShellView> {
  if (!(SUPPORTED_LOGIN_SHELLS as readonly string[]).includes(shell)) {
    return { status: 'failed', shell, error: `unsupported login shell ${shell}` };
  }
  try {
    const stdout = await run(shell, ['-l', '-c', LOGIN_SHELL_PRINT_SCRIPT], LOGIN_SHELL_TIMEOUT_MS);
    const values = parseLoginShellOutput(stdout);
    if (values === null) return { status: 'failed', shell, error: 'login shell output had no value block' };
    return { status: 'read', shell, values };
  } catch (error) {
    return { status: 'failed', shell, error: error instanceof Error ? error.message : String(error) };
  }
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
