import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { SpawnChild } from '../chat/chatProcess.ts';
import { firstExecutable } from '../keelSetup.ts';
import { PROGRESS_FILE_ENV } from '../../shared/progress.ts';
import { isPlainObject } from '../settingsEnv.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import { AppServerClient, type Params, type RequestId } from './appServerClient.ts';
import { askFrom, eventFrom, isCodexThreadId, type CodexEvent } from './codexEvents.ts';
import { codexServerArgs, isLimited, limitedThread, mcpServersIn } from './codexLimits.ts';

export const CODEX_CANDIDATES = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'] as const;
export const CODEX_GRACE_MS = 3000;
export const CODEX_NOT_LIMITED_TEXT = 'Stopped: Codex did not confirm the read-only limits binnacle asked for. Update Codex and try again.';
export const CODEX_UNREADABLE_CONFIG_TEXT = 'Stopped: Codex did not say which MCP servers its config names, so binnacle could not switch them off.';
export const CODEX_NO_THREAD_TEXT = 'Stopped: Codex gave no thread id binnacle can use.';
const STDERR_TAIL_CHARS = 2000;
const CLIENT_INFO = { name: 'binnacle', title: 'binnacle', version: '0' };
const STARTING_MCP_STATES: ReadonlySet<unknown> = new Set(['starting', 'ready']);

export function findCodex(isExecutable: (file: string) => Promise<boolean>): Promise<string | null> {
  return firstExecutable(CODEX_CANDIDATES, isExecutable);
}

export function mcpStartedText(name: string): string {
  return `Stopped: Codex started the MCP server "${name}", which binnacle had switched off.`;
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
  event(event: CodexEvent): void;
  done(end: CodexTurnEnd): void;
}

export interface CodexTurnEnd {
  exitCode: number | null;
  stderrTail: string;
}

export interface CodexTurn {
  pid: number | null;
  allow(askId: string): boolean;
  deny(askId: string): boolean;
  interrupt(): void;
  kill(): void;
}

export type CodexTurnStarter = (request: CodexTurnRequest, handlers: CodexTurnHandlers) => CodexTurn;

export type SignalGroup = (groupLeaderPid: number, signal: NodeJS.Signals) => void;

export interface CodexTurnDeps {
  spawnChild?: SpawnChild;
  signalGroup?: SignalGroup;
  graceMs?: number;
  newProfile?: () => string;
}

const signalProcessGroup: SignalGroup = (groupLeaderPid, signal) => void process.kill(-groupLeaderPid, signal);
const randomProfile = (): string => `binnacle_${randomBytes(12).toString('hex')}`;

export function codexTurnStarter({ spawnChild = spawn, signalGroup = signalProcessGroup, graceMs = CODEX_GRACE_MS, newProfile = randomProfile }: CodexTurnDeps = {}): CodexTurnStarter {
  return (request, handlers) => {
    const child = spawnChild(request.codexPath, codexServerArgs(), { cwd: request.cwd, env: codexTurnEnv(request), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    return new AppServerTurn(child, request, handlers, { signalGroup, graceMs, profile: newProfile() });
  };
}

class AppServerTurn implements CodexTurn {
  readonly pid: number | null;
  readonly #child: ChildProcess;
  readonly #client: AppServerClient;
  readonly #handlers: CodexTurnHandlers;
  readonly #how: { signalGroup: SignalGroup; graceMs: number; profile: string };
  readonly #openAsks = new Map<string, { id: RequestId; denial: Params; grant: Params | null }>();
  readonly #timers = new Set<NodeJS.Timeout>();
  #threadId: string | null = null;
  #turnId: string | null = null;
  #interrupted = false;
  #over = false;
  #exited = false;
  #stderrTail = '';

  constructor(child: ChildProcess, request: CodexTurnRequest, handlers: CodexTurnHandlers, how: { signalGroup: SignalGroup; graceMs: number; profile: string }) {
    this.#child = child;
    this.#handlers = handlers;
    this.#how = how;
    this.pid = child.pid ?? null;
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (text: string) => this.#keepStderr(text));
    this.#client = new AppServerClient(child, {
      notified: (method, params) => this.#notified(method, params),
      asked: (id, method, params) => this.#asked(id, method, params),
    });
    child.once('error', (error) => {
      this.#keepStderr(error.message);
      this.#finish(null);
    });
    child.once('close', (code) => this.#finish(code));
    void this.#run(request).catch((error: unknown) => this.#fail(error instanceof Error ? error.message : String(error)));
  }

  allow(askId: string): boolean {
    const open = this.#openAsks.get(askId);
    if (open === undefined || open.grant === null || this.#interrupted || this.#over) return false;
    this.#openAsks.delete(askId);
    this.#client.answer(open.id, open.grant);
    return true;
  }

  deny(askId: string): boolean {
    const open = this.#openAsks.get(askId);
    if (open === undefined || this.#over) return false;
    this.#openAsks.delete(askId);
    this.#client.answer(open.id, open.denial);
    return true;
  }

  interrupt(): void {
    this.#interrupted = true;
    if (this.#threadId === null || this.#turnId === null) {
      this.kill();
      return;
    }
    this.#after(() => this.kill());
    this.#client.request('turn/interrupt', { threadId: this.#threadId, turnId: this.#turnId }).catch(() => this.kill());
  }

  kill(): void {
    this.#over = true;
    this.#signal('SIGTERM');
    this.#after(() => this.#signal('SIGKILL'));
  }

  async #run({ cwd, threadId, prompt }: CodexTurnRequest): Promise<void> {
    const { codexHome } = await this.#client.request('initialize', { clientInfo: CLIENT_INFO, capabilities: null });
    this.#client.notify('initialized');
    const mcpServers = mcpServersIn(await this.#client.request('config/read', { cwd, includeLayers: false }));
    if (mcpServers === null) return this.#fail(CODEX_UNREADABLE_CONFIG_TEXT);
    if (typeof codexHome !== 'string') return this.#fail(CODEX_NOT_LIMITED_TEXT);

    const { profile } = this.#how;
    const limits = limitedThread({ cwd, codexHome, profile, mcpServers });
    const opened = await (threadId === null ? this.#client.request('thread/start', limits) : this.#client.request('thread/resume', { ...limits, threadId, excludeTurns: true }));
    if (!isLimited(opened, profile)) return this.#fail(CODEX_NOT_LIMITED_TEXT);
    const openedId = isPlainObject(opened.thread) ? opened.thread.id : null;
    if (!isCodexThreadId(openedId)) return this.#fail(CODEX_NO_THREAD_TEXT);
    if (this.#over) return;

    this.#threadId = openedId;
    this.#handlers.event({ type: 'thread', threadId: openedId });
    const started = await this.#client.request('turn/start', { threadId: openedId, input: [{ type: 'text', text: prompt, text_elements: [] }] });
    if (isPlainObject(started.turn) && typeof started.turn.id === 'string') this.#turnId = started.turn.id;
  }

  #notified(method: string, params: Params): void {
    if (this.#over) return;
    if (method === 'mcpServer/startupStatus/updated' && STARTING_MCP_STATES.has(params.status)) {
      this.#fail(mcpStartedText(String(params.name)));
      return;
    }
    if (method === 'serverRequest/resolved') {
      const askId = String(params.requestId);
      this.#openAsks.delete(askId);
      this.#handlers.event({ type: 'settled', askId });
      return;
    }
    if (this.#threadId === null || params.threadId !== this.#threadId) return;
    const event = eventFrom(method, params);
    if (event !== null) this.#handlers.event(event);
    if (method === 'turn/completed') this.#endServer();
  }

  #asked(id: RequestId, method: string, params: Params): void {
    const known = askFrom(id, method, params, this.#threadId);
    if (known === null || this.#over) {
      this.#client.refuse(id, method);
      return;
    }
    this.#openAsks.set(known.ask.id, { id, denial: known.denial, grant: known.grant });
    this.#handlers.event({ type: 'asks', ask: known.ask });
  }

  #fail(text: string): void {
    if (this.#over || this.#exited) return;
    this.#handlers.event({ type: 'failure', text });
    this.kill();
  }

  #endServer(): void {
    this.#over = true;
    this.#client.end();
    this.#after(() => this.kill());
  }

  #signal(signal: NodeJS.Signals): void {
    if (this.#exited || this.pid === null) return;
    try {
      this.#how.signalGroup(this.pid, signal);
    } catch {
      this.#child.kill(signal);
    }
  }

  #after(act: () => void): void {
    if (this.#exited) return;
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      if (!this.#exited) act();
    }, this.#how.graceMs);
    this.#timers.add(timer);
  }

  #keepStderr(text: string): void {
    this.#stderrTail = (this.#stderrTail + text).slice(-STDERR_TAIL_CHARS);
  }

  #finish(exitCode: number | null): void {
    if (this.#exited) return;
    this.#exited = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#handlers.done({ exitCode, stderrTail: this.#stderrTail });
  }
}

export function codexTurnEnv(request: Pick<CodexTurnRequest, 'env' | 'progressFile'>): Record<string, string> {
  return request.progressFile === undefined ? { ...request.env } : { ...request.env, [PROGRESS_FILE_ENV]: request.progressFile };
}
