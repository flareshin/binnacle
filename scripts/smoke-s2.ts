import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const USAGE = 'node scripts/smoke-s2.ts (--app <binnacle.app> | --dev) --repo <scratch repo> --user-data <dir>';
const LOG_FILE = path.join(os.homedir(), 'Library/Logs/binnacle/main.log');
const FORBIDDEN_SETTINGS = { env: { NODE_OPTIONS: '--require /dev/null' } };
const STEP_TIMEOUT_MS = 120_000;
const EXIT_TIMEOUT_MS = 30_000;
const POLL_MS = 200;

interface LogLine {
  at: string;
  event: string;
  fields: Record<string, unknown>;
}

const options = parseOptions(process.argv.slice(2));
const logStart = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;

await runStep('s2', async (fromOffset) => {
  const ready = await waitForEvent('smoke.session_ready', fromOffset);
  const settingsLocal = String(ready.fields.settingsLocal);
  mkdirSync(path.dirname(settingsLocal), { recursive: true });
  writeFileSync(settingsLocal, JSON.stringify(FORBIDDEN_SETTINGS));
  report('driver.wrote_forbidden_env', { settingsLocal, settings: FORBIDDEN_SETTINGS });

  await waitForEvent('smoke.stopped', fromOffset);
  rmSync(settingsLocal);
  rmdirSync(path.dirname(settingsLocal));
  report('driver.removed_setting', { settingsLocal });
});

await runStep('orphan', async (fromOffset) => {
  await waitForEvent('smoke.orphan_ready', fromOffset);
  const start = await waitForEvent('app.start', fromOffset);
  const spawned = await waitForEvent('session.spawned', fromOffset);
  const mainPid = Number(start.fields.pid);
  const claudePid = Number(spawned.fields.pid);
  process.kill(mainPid, 'SIGKILL');
  report('driver.killed_main', { mainPid, claudePid });
  await waitForExit(mainPid);
  await sleep(1000);
  report('driver.after_main_killed', { claude: psRow(claudePid) });
}, { waitForQuit: false });

await runStep('persisted', async () => {});

report('driver.ps_leftovers', { rows: leftoverProcesses() });
report('driver.log', { lines: readLogLines(logStart).map((line) => `${line.event} ${JSON.stringify(line.fields)}`) });

async function runStep(step: string, during: (fromOffset: number) => Promise<void>, { waitForQuit = true } = {}): Promise<void> {
  const fromOffset = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;
  launch(step);
  report('driver.launched', { step });
  await during(fromOffset);
  if (!waitForQuit) return;
  await waitForEvent('app.sessions_closed', fromOffset);
  const start = await waitForEvent('app.start', fromOffset);
  await waitForExit(Number(start.fields.pid));
  report('driver.exited', { step, mainPid: start.fields.pid });
}

function launch(step: string): void {
  const env = {
    BINNACLE_SMOKE_REPO: options.repo,
    BINNACLE_SMOKE_STEP: step,
    BINNACLE_SMOKE_USER_DATA: options.userData,
  };
  if (options.app) {
    const envArgs = Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`]);
    execFileSync('/usr/bin/open', ['-n', ...envArgs, options.app]);
    return;
  }
  const electron = path.resolve('node_modules/.bin/electron');
  spawn(electron, ['.'], { env: { ...process.env, ...env }, stdio: 'ignore', detached: true }).unref();
}

async function waitForEvent(event: string, fromOffset: number): Promise<LogLine> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += POLL_MS) {
    const found = readLogLines(fromOffset).find((line) => line.event === event);
    if (found) return found;
    const failed = readLogLines(fromOffset).find((line) => line.event === 'smoke.failed');
    if (failed) throw new Error(`smoke failed: ${JSON.stringify(failed.fields)}`);
    await sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${event}`);
}

async function waitForExit(pid: number): Promise<void> {
  for (let waited = 0; waited < EXIT_TIMEOUT_MS; waited += POLL_MS) {
    if (!isAlive(pid)) return;
    await sleep(POLL_MS);
  }
  throw new Error(`pid ${pid} still alive after ${EXIT_TIMEOUT_MS} ms`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function psRow(pid: number): string | null {
  try {
    return execFileSync('/bin/ps', ['-o', 'pid=,ppid=,lstart=,comm=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C' } }).trim();
  } catch {
    return null;
  }
}

function leftoverProcesses(): string[] {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n');
  return rows.filter((row) => /binnacle\.app\/Contents|claude --session-id|spawn-helper|\/binnacle\/node_modules\/electron/.test(row));
}

function readLogLines(fromOffset: number): LogLine[] {
  if (!existsSync(LOG_FILE)) return [];
  return readFileSync(LOG_FILE).subarray(fromOffset).toString('utf8').split('\n').flatMap((line) => {
    const match = /^(\S+) (\S+) (.*)$/.exec(line);
    if (!match) return [];
    try {
      return [{ at: match[1]!, event: match[2]!, fields: JSON.parse(match[3]!) as Record<string, unknown> }];
    } catch {
      return [];
    }
  });
}

function report(event: string, fields: Record<string, unknown>): void {
  console.log(`${new Date().toISOString()} ${event} ${JSON.stringify(fields)}`);
}

function parseOptions(args: string[]): { app: string | null; repo: string; userData: string } {
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    return index === -1 ? null : (args[index + 1] ?? null);
  };
  const app = value('--app');
  const repo = value('--repo');
  const userData = value('--user-data');
  if ((!app && !args.includes('--dev')) || !repo || !userData) throw new Error(USAGE);
  return { app, repo, userData };
}
