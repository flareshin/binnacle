import { spawn } from 'node-pty';
import type { PtySpawner } from './pty.ts';

export const spawnNodePty: PtySpawner = (file, args, options) => {
  const pty = spawn(file, [...args], {
    name: options.env.TERM ?? 'xterm-256color',
    cwd: options.cwd,
    env: { ...options.env },
    cols: options.cols,
    rows: options.rows,
  });
  return {
    pid: pty.pid,
    onData: (listener) => void pty.onData(listener),
    onExit: (listener) => void pty.onExit(({ exitCode, signal }) => listener({ exitCode, signal })),
    write: (data) => pty.write(data),
    resize: (cols, rows) => pty.resize(cols, rows),
  };
};
