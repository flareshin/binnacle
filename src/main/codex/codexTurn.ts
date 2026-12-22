import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { SpawnChild } from '../chat/chatProcess.ts';
import { firstExecutable } from '../keelSetup.ts';
import { PROGRESS_FILE_ENV } from '../../shared/progress.ts';
import type { SpawnEnv } from '../spawnEnv.ts';

export const CODEX_CANDIDATES = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'] as const;
export const CODEX_SANDBOX = 'read-only';
export const CODEX_FEATURES_OFF = ['apps', 'plugins', 'image_generation'] as const;
const STDERR_TAIL_CHARS = 2000;

export function findCodex(isExecutable: (file: string) => Promise<boolean>): Promise<string | null> {
  return firstExecutable(CODEX_CANDIDATES, isExecutable);
}

export function codexTurnArgs(cwd: string, threadId: string | null): string[] {
  const args = ['exec', '--json', '--ignore-user-config', ...CODEX_FEATURES_OFF.flatMap((feature) => ['--disable', feature]), '--sandbox', CODEX_SANDBOX, '--config', 'approval_policy="never"', '--config', 'web_search="disabled"', '--cd', cwd];
  return threadId === null ? args : [...args, 'resume', threadId];
}

export interface CodexTurnRequest {
  codexPath: string;
  cwd: string;
  env: SpawnEnv;
  threadId: string | null;
  prompt: string;
  progressFile?: string;
}

export interface CodexTurnHandlers {
  line(line: string): void;
  done(end: CodexTurnEnd): void;
}

export interface CodexTurnEnd {
  exitCode: number | null;
  stderrTail: string;
}

export interface CodexTurn {
  pid: number | null;
  stop(): void;
}

export type CodexTurnStarter = (request: CodexTurnRequest, handlers: CodexTurnHandlers) => CodexTurn;

export type SignalGroup = (groupLeaderPid: number, signal: NodeJS.Signals) => void;

const signalProcessGroup: SignalGroup = (groupLeaderPid, signal) => void process.kill(-groupLeaderPid, signal);

export function codexTurnStarter(spawnChild: SpawnChild = spawn, signalGroup: SignalGroup = signalProcessGroup): CodexTurnStarter {
  return (request, handlers) => {
    const child = spawnChild(request.codexPath, codexTurnArgs(request.cwd, request.threadId), { cwd: request.cwd, env: codexTurnEnv(request), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let stderrTail = '';
    let finished = false;
    const finish = (exitCode: number | null): void => {
      if (finished) return;
      finished = true;
      handlers.done({ exitCode, stderrTail });
    };
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => {
      stderrTail = (stderrTail + text).slice(-STDERR_TAIL_CHARS);
    });
    if (child.stdout) readLines(child.stdout, handlers.line);
    child.once('error', (error) => {
      stderrTail = (stderrTail + error.message).slice(-STDERR_TAIL_CHARS);
      finish(null);
    });
    child.once('close', (code) => finish(code));
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(request.prompt);
    const pid = child.pid ?? null;
    const stop = (): void => {
      if (finished || pid === null) return;
      try {
        signalGroup(pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    };
    return { pid, stop };
  };
}

function readLines(output: Readable, onLine: (line: string) => void): void {
  let unfinished = '';
  output.setEncoding('utf8');
  output.on('data', (text: string) => {
    const [first = '', ...rest] = text.split('\n');
    const lines = [unfinished + first, ...rest];
    unfinished = lines.pop() ?? '';
    for (const line of lines) onLine(withoutCarriageReturn(line));
  });
  output.on('end', () => {
    if (unfinished !== '') onLine(withoutCarriageReturn(unfinished));
  });
}

function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

export function codexTurnEnv(request: Pick<CodexTurnRequest, 'env' | 'progressFile'>): Record<string, string> {
  return request.progressFile === undefined ? { ...request.env } : { ...request.env, [PROGRESS_FILE_ENV]: request.progressFile };
}
