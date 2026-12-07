import type { PtyExit, PtyProcess, PtySpawnOptions } from '../../src/main/pty.ts';

export class FakePty implements PtyProcess {
  readonly written: string[] = [];
  readonly sizes: Array<[number, number]> = [];
  #data: Array<(data: string) => void> = [];
  #exit: Array<(exit: PtyExit) => void> = [];
  readonly pid: number;
  readonly file: string;
  readonly args: readonly string[];
  readonly options: PtySpawnOptions;
  constructor(pid: number, file: string, args: readonly string[], options: PtySpawnOptions) {
    this.pid = pid;
    this.file = file;
    this.args = args;
    this.options = options;
  }
  onData(listener: (data: string) => void) {
    this.#data.push(listener);
  }
  onExit(listener: (exit: PtyExit) => void) {
    this.#exit.push(listener);
  }
  write(data: string) {
    this.written.push(data);
  }
  resize(cols: number, rows: number) {
    this.sizes.push([cols, rows]);
  }
  emit(data: string) {
    for (const listener of this.#data) listener(data);
  }
  exit(exitCode: number) {
    for (const listener of this.#exit) listener({ exitCode });
  }
}
