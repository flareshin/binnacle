import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const USAGE = 'node scripts/smoke-s5.ts --app <binnacle.app> --repo <scratch repo> --user-data <dir> --captures <dir>';
const LOG_DIR = path.join(os.homedir(), 'Library/Logs/binnacle');
const LOG_FILE = path.join(LOG_DIR, 'main.log');
const CAPTURE = /^smoke-s5-.*\.png$/;
const STEP_TIMEOUT_MS = 240_000;
const EXIT_TIMEOUT_MS = 30_000;
const POLL_MS = 200;
const LEFTOVER = /binnacle\.app\/Contents|claude --session-id|spawn-helper|keel evidence/;

interface LogLine {
  event: string;
  fields: Record<string, unknown>;
}

const options = parseOptions(process.argv.slice(2));
const fromOffset = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;
const startedAt = Date.now();

execFileSync('/usr/bin/open', ['-n', '--env', `BINNACLE_SMOKE_REPO=${options.repo}`, '--env', 'BINNACLE_SMOKE_STEP=s5', '--env', `BINNACLE_SMOKE_USER_DATA=${options.userData}`, options.app]);
report('driver.launched', { step: 's5' });
await waitForEvent('smoke.s5_done');
await waitForEvent('app.sessions_closed');
const start = await waitForEvent('app.start');
await waitForExit(Number(start.fields.pid));
report('driver.exited', { mainPid: start.fields.pid });
report('driver.ps_leftovers', { rows: leftoverProcesses(), spawnedAlive: spawnedPidsAlive() });
report('driver.captures', { copied: copyCaptures(options.captures) });
for (const line of readLogLines()) console.log(`${line.event} ${JSON.stringify(line.fields)}`);

async function waitForEvent(event: string): Promise<LogLine> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += POLL_MS) {
    const lines = readLogLines();
    const failed = lines.find((line) => line.event === 'smoke.failed');
    if (failed) throw new Error(`smoke failed: ${JSON.stringify(failed.fields)}`);
    const found = lines.find((line) => line.event === event);
    if (found) return found;
    await sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${event}`);
}

async function waitForExit(pid: number): Promise<void> {
  for (let waited = 0; waited < EXIT_TIMEOUT_MS; waited += POLL_MS) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`pid ${pid} still alive after ${EXIT_TIMEOUT_MS} ms`);
}

function copyCaptures(target: string): string[] {
  return readdirSync(LOG_DIR)
    .filter((file) => CAPTURE.test(file) && statSync(path.join(LOG_DIR, file)).mtimeMs >= startedAt)
    .map((file) => {
      copyFileSync(path.join(LOG_DIR, file), path.join(target, file));
      return path.join(target, file);
    });
}

function spawnedPidsAlive(): number[] {
  const pids = readLogLines().filter((line) => line.event === 'session.spawned').map((line) => Number(line.fields.pid));
  return pids.filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
}

function leftoverProcesses(): string[] {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n');
  return rows.filter((row) => LEFTOVER.test(row));
}

function readLogLines(): LogLine[] {
  if (!existsSync(LOG_FILE)) return [];
  return readFileSync(LOG_FILE).subarray(fromOffset).toString('utf8').split('\n').flatMap((line) => {
    const match = /^(\S+) (\S+) (.*)$/.exec(line);
    if (!match) return [];
    try {
      return [{ event: match[2]!, fields: JSON.parse(match[3]!) as Record<string, unknown> }];
    } catch {
      return [];
    }
  });
}

function report(event: string, fields: Record<string, unknown>): void {
  console.log(`${new Date().toISOString()} ${event} ${JSON.stringify(fields)}`);
}

function parseOptions(args: string[]): { app: string; repo: string; userData: string; captures: string } {
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    const found = index === -1 ? undefined : args[index + 1];
    if (!found) throw new Error(USAGE);
    return found;
  };
  return { app: path.resolve(value('--app')), repo: path.resolve(value('--repo')), userData: path.resolve(value('--user-data')), captures: path.resolve(value('--captures')) };
}
