import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess, SpawnOptions as NodeSpawnOptions } from 'node:child_process';
import type { AccountInfo, ModelInfo, PermissionResult, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChatAuth } from '../../src/shared/auth.ts';
import type { ChatControls, ChatItem } from '../../src/shared/chat.ts';
import type { SessionDelivery } from '../../src/shared/delivery.ts';
import type { SessionState } from '../../src/shared/ipc.ts';
import { chatQueryOptions, type ChatQuery, type ChatQueryRequest } from '../../src/main/chat/chatQuery.ts';
import { ChatSession, type ChatSessionEvents, type ChatSessionRequest } from '../../src/main/chat/chatSession.ts';
import { InputQueue } from '../../src/main/chat/inputQueue.ts';
import type { SessionCoordination } from '../../src/main/chat/sessionSend.ts';
import type { SessionDeny } from '../../src/main/keelLogs.ts';

export const CLAUDE = '/Users/owner/.local/bin/claude';
export const SESSION_ID = '00000000-0000-4000-8000-0000000000c1';

export class FakeChild extends EventEmitter {
  readonly pid: number;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly killed = false;
  readonly exitCode = null;
  readonly command: string;
  readonly args: readonly string[];
  readonly options: NodeSpawnOptions;
  constructor(pid: number, command: string, args: readonly string[], options: NodeSpawnOptions) {
    super();
    this.pid = pid;
    this.command = command;
    this.args = args;
    this.options = options;
  }
  kill(): boolean {
    return true;
  }
}

export const NO_TOOL_USE_ID = null;
export const SIGNED_IN_ACCOUNT: AccountInfo = { email: 'owner@example.com', organization: 'Owner Org', subscriptionType: 'max', tokenSource: 'claude.ai', apiProvider: 'firstParty' };

export class FakeQuery implements ChatQuery {
  readonly stream = new InputQueue<SDKMessage>();
  readonly prompts: SDKUserMessage[] = [];
  interrupts = 0;
  closed = 0;
  accountReads = 0;
  account: () => Promise<AccountInfo> = () => Promise.resolve(SIGNED_IN_ACCOUNT);
  models: ModelInfo[] = [];
  readonly modelCalls: Array<string | undefined> = [];
  readonly flagCalls: unknown[] = [];
  rejectControl: Error | null = null;
  interruptResult: Promise<undefined> | null = null;
  #failure: Error | null = null;
  #toolUseCount = 0;
  readonly request: ChatQueryRequest;
  constructor(prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest) {
    this.request = request;
    void (async () => {
      for await (const message of prompt) this.prompts.push(message);
    })();
  }
  interrupt(): Promise<undefined> {
    this.interrupts += 1;
    const result = this.interruptResult ?? Promise.resolve(undefined);
    this.interruptResult = null;
    return this.rejectControl ? Promise.reject(this.rejectControl) : result;
  }
  close(): void {
    this.closed += 1;
    this.stream.end();
  }
  accountInfo(): Promise<AccountInfo> {
    this.accountReads += 1;
    return this.account();
  }
  contextUsage: unknown = null;
  contextUsageFailure: Error | null = null;
  contextReads: unknown[] = [];
  contextUsageAfter: Promise<unknown> | null = null;
  getContextUsage(opts?: unknown): Promise<never> {
    this.contextReads.push(opts);
    if (this.contextUsageAfter) return this.contextUsageAfter as Promise<never>;
    return this.contextUsageFailure ? Promise.reject(this.contextUsageFailure) : Promise.resolve(this.contextUsage as never);
  }
  supportedModels(): Promise<ModelInfo[]> {
    return Promise.resolve(this.models);
  }
  commands: unknown[] = [];
  commandsFailure: Error | null = null;
  commandsAfter: Promise<unknown> = Promise.resolve();
  async supportedCommands(): Promise<never[]> {
    await this.commandsAfter;
    if (this.commandsFailure) throw this.commandsFailure;
    return this.commands as never[];
  }
  setModel(model?: string): Promise<void> {
    if (this.rejectControl) return Promise.reject(this.rejectControl);
    this.modelCalls.push(model);
    return Promise.resolve();
  }
  applyFlagSettings(settings: unknown): Promise<void> {
    if (this.rejectControl) return Promise.reject(this.rejectControl);
    this.flagCalls.push(settings);
    return Promise.resolve();
  }
  emit(message: unknown): void {
    this.stream.push(message as SDKMessage);
  }
  ask(tool: string, input: Record<string, unknown>, title?: string, toolUseID = this.#unusedToolUseId()): { result: Promise<PermissionResult | null>; abort: AbortController } {
    const abort = new AbortController();
    return { result: chatQueryOptions(this.request).canUseTool!(tool, input, { signal: abort.signal, title, toolUseID, requestId: 'r' }), abort };
  }
  askThroughHook(tool: string, input: unknown, toolUseID: string | typeof NO_TOOL_USE_ID = this.#unusedToolUseId()): { result: Promise<unknown>; abort: AbortController } {
    const abort = new AbortController();
    const hook = chatQueryOptions(this.request).hooks!.PermissionRequest![0]!.hooks[0]!;
    const hookInput = { hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: input, session_id: this.request.sessionId, transcript_path: '', cwd: this.request.cwd };
    return { result: hook(hookInput as never, toolUseID === NO_TOOL_USE_ID ? undefined : toolUseID, { signal: abort.signal }), abort };
  }
  #unusedToolUseId(): string {
    this.#toolUseCount += 1;
    return `toolu_asked_${this.#toolUseCount}`;
  }
  fail(error: Error): void {
    this.#failure = error;
    this.stream.end();
  }
  async *[Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    for await (const message of this.stream) yield message;
    if (this.#failure) throw this.#failure;
  }
}

export function chatHarness(options: { denies?: SessionDeny[]; spawn?: boolean; models?: ModelInfo[]; commands?: unknown[]; commandsFailure?: Error; commandsAfter?: Promise<unknown>; permissionPromptsDeniedIn?: string; coordination?: SessionCoordination } = {}) {
  let clock = 0;
  const items: ChatItem[] = [];
  const states: SessionState[] = [];
  const auths: ChatAuth[] = [];
  const controls: ChatControls[] = [];
  const deliveries: SessionDelivery[] = [];
  const logs: Array<[string, Record<string, unknown>]> = [];
  const children: FakeChild[] = [];
  const queries: FakeQuery[] = [];
  const denies = options.denies ?? [];
  const session = new ChatSession(
    {
      startQuery: (prompt, request) => {
        const query = new FakeQuery(prompt, request);
        query.models = options.models ?? [];
        query.commands = options.commands ?? [];
        query.commandsFailure = options.commandsFailure ?? null;
        query.commandsAfter = options.commandsAfter ?? Promise.resolve();
        queries.push(query);
        if (options.spawn !== false) request.spawn({ command: CLAUDE, args: ['--output-format', 'stream-json'], cwd: '/repos/scratch', env: { HOME: '/Users/owner', EMPTY: undefined }, signal: new AbortController().signal });
        return query;
      },
      now: () => clock,
      log: (event, fields) => logs.push([event, fields]),
      readDenies: () => Promise.resolve(denies),
      permissionPromptsDeniedIn: () => options.permissionPromptsDeniedIn ?? null,
      spawnChild: (command, args, spawnOptions) => {
        const child = new FakeChild(4242, command, args, spawnOptions);
        children.push(child);
        return child as unknown as ChildProcess;
      },
    },
    { item: (item) => items.push(item), state: (state) => states.push(state), started: () => undefined, auth: (auth) => auths.push(auth), controls: (value) => controls.push(value), delivery: (delivery) => deliveries.push(delivery) },
    { sessionId: SESSION_ID, cwd: '/repos/scratch', claudePath: CLAUDE, env: { HOME: '/Users/owner' }, readShellTabs: () => [], ...(options.coordination ? { coordination: options.coordination } : {}) },
  );
  const latest = (id: string) => [...items].reverse().find((item) => item.id === id);
  return { session, items, states, auths, controls, deliveries, logs, children, query: queries[0]!, latest, advance: (ms: number) => (clock += ms), denies };
}

export function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export function fakeChatStarter(pid: number) {
  const started: Array<{ request: ChatSessionRequest; query: FakeQuery; session: ChatSession }> = [];
  const starter = (request: ChatSessionRequest, events: ChatSessionEvents): ChatSession => {
    let query: FakeQuery | null = null;
    const session = new ChatSession(
      {
        startQuery: (prompt, queryRequest) => {
          query = new FakeQuery(prompt, queryRequest);
          queryRequest.spawn({ command: request.claudePath, args: [], cwd: request.cwd, env: { ...request.env }, signal: new AbortController().signal });
          return query;
        },
        now: () => 0,
        log: () => undefined,
        readDenies: () => Promise.resolve([]),
        permissionPromptsDeniedIn: () => null,
        spawnChild: (command, args, options) => new FakeChild(pid, command, args, options) as unknown as ChildProcess,
      },
      events,
      request,
    );
    started.push({ request, query: query!, session });
    return session;
  };
  return { starter, started };
}
