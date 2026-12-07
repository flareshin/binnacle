import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parsePsMemoryRows, type PsMemoryRow } from './memory.ts';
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

export function listProcessMemory(signal: AbortSignal): Promise<PsMemoryRow[]> {
  return new Promise((resolve, reject) => {
    execFile(PS_BINARY, ['-A', '-o', 'pid=,ppid=,rss=,comm='], { env: { LC_ALL: 'C' }, maxBuffer: 8 * 1024 * 1024, signal }, (error, stdout) => {
      if (error) reject(error);
      else resolve(parsePsMemoryRows(stdout));
    });
  });
}
