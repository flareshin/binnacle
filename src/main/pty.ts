import type { SpawnEnv } from './spawnEnv.ts';

export interface PtySpawnOptions {
  cwd: string;
  env: SpawnEnv;
  cols: number;
  rows: number;
}

export interface PtyExit {
  exitCode: number;
  signal?: number;
}

export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exit: PtyExit) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
}

export type PtySpawner = (file: string, args: readonly string[], options: PtySpawnOptions) => PtyProcess;
