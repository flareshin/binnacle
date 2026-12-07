import type { KillReport } from './processTree.ts';
import type { PtySpawner } from './pty.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const PROBE_TIMEOUT_MS = 15_000;

export type ProbeResult =
  | { status: 'exited'; pid: number; exitCode: number; output: string }
  | { status: 'timed_out'; pid: number; output: string; kill: KillReport }
  | { status: 'spawn_failed'; message: string };

export interface ProbeRequest {
  file: string;
  args: readonly string[];
  cwd: string;
  env: SpawnEnv;
}

export function runPtyProbe(
  spawnPty: PtySpawner,
  killTree: (pid: number) => Promise<KillReport>,
  request: ProbeRequest,
): Promise<ProbeResult> {
  let pty;
  try {
    pty = spawnPty(request.file, request.args, { cwd: request.cwd, env: request.env, cols: 120, rows: 24 });
  } catch (error) {
    return Promise.resolve({ status: 'spawn_failed', message: error instanceof Error ? error.message : String(error) });
  }
  const { pid } = pty;
  let output = '';
  pty.onData((data) => {
    output += data;
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      void killTree(pid).then((kill) => resolve({ status: 'timed_out', pid, output, kill }));
    }, PROBE_TIMEOUT_MS);
    pty.onExit(({ exitCode }) => {
      clearTimeout(timer);
      resolve({ status: 'exited', pid, exitCode, output });
    });
  });
}
