import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { isNoSuchProcess, parsePsRows, type ProcessControl } from './processTree.ts';

const PS_BINARY = '/bin/ps';

export const osProcessControl: ProcessControl = {
  list: () =>
    new Promise((resolve, reject) => {
      execFile(PS_BINARY, ['-A', '-o', 'pid=,ppid=,pgid='], { env: {} }, (error, stdout) => {
        if (error) reject(error);
        else resolve(parsePsRows(stdout));
      });
    }),
  signal: (target, signal) => process.kill(target, signal),
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (isNoSuchProcess(error)) return false;
      throw error;
    }
  },
  sleep: (ms) => sleep(ms),
};
