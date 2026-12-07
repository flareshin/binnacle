import { spawn, type ChildProcess, type SpawnOptions as NodeSpawnOptions } from 'node:child_process';
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';

export type SpawnChild = (command: string, args: readonly string[], options: NodeSpawnOptions) => ChildProcess;

export interface ChatProcessHooks {
  mayStart(): boolean;
  started(pid: number, envNames: string[]): void;
  stderr(text: string): void;
  exited(code: number | null, signal: NodeJS.Signals | null): void;
}

export function pinnedClaudeSpawner(claudePath: string, hooks: ChatProcessHooks, spawnChild: SpawnChild = spawn): (options: SpawnOptions) => SpawnedProcess {
  return (options) => {
    if (options.command !== claudePath) throw new Error(`refused to start ${options.command}: chat runs only the pinned claude at ${claudePath}`);
    if (!hooks.mayStart()) throw new Error('the chat session closed before claude started');
    const env = definedEntries(options.env);
    const child = spawnChild(options.command, options.args, { cwd: options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => hooks.stderr(text));
    child.once('exit', (code, signal) => hooks.exited(code, signal));
    if (child.pid !== undefined) hooks.started(child.pid, Object.keys(env));
    return child as SpawnedProcess;
  };
}

function definedEntries(env: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}
