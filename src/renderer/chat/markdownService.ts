import { acceptedTree, MAX_MARKDOWN_CHARS, type AcceptedTree, type MarkdownParse, type MdNode } from './markdownNodes.ts';

export const PARSE_WATCHDOG_MS = 400;
export const PARSE_ATTEMPTS = 2;
export const WORKER_START_LIMIT_MS = 5000;
export const WORKER_START_ATTEMPTS = 3;
export const QUEUED_JOB_LIMIT = 64;
export const QUEUED_CHAR_LIMIT = 1024 * 1024;
export const WAIT_BEFORE_AGING_MS = 2000;
export const REMEMBERED_RESULTS = 256;
export const REMEMBERED_RESULT_BYTES = 64 * 1024 * 1024;
export const REMEMBERED_STOPPED_SOURCES = 256;
export const BYTES_PER_PARENT_NODE = 150;
export const BYTES_PER_LEAF_NODE = 85;
export const BYTES_PER_CHAR = 2;

export interface MarkdownRequest {
  id: number;
  source: string;
}
export type MarkdownReply = { kind: 'ready' } | { kind: 'parsed'; id: number; parse: MarkdownParse };

export type Drawing = { status: 'pending' } | { status: 'drawn'; tree: readonly MdNode[] } | { status: 'plain' };
export type MarkdownPlace = 'artifact' | 'chat';
export type WorkerFailure = 'error' | 'messageerror';

export interface WorkerEvents {
  message(data: unknown): void;
  failed(reason: WorkerFailure): void;
}

export interface WorkerHandle {
  post(request: MarkdownRequest): void;
  terminate(): void;
}

export interface MarkdownServiceDeps {
  startWorker(events: WorkerEvents): WorkerHandle;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  now(): number;
  report(event: string, detail: Record<string, unknown>): void;
}

const PENDING: Drawing = { status: 'pending' };
const PLAIN: Drawing = { status: 'plain' };

interface Job {
  id: number;
  source: string;
  place: MarkdownPlace;
  queuedAt: number;
  attempts: number;
  status: 'queued' | 'parsing' | 'dropped';
}

interface Remembered {
  drawing: Drawing;
  bytes: number;
}

type WorkerState =
  | { phase: 'none' }
  | { phase: 'starting'; handle: WorkerHandle; generation: number; timer: unknown }
  | { phase: 'ready'; handle: WorkerHandle; generation: number }
  | { phase: 'parsing'; handle: WorkerHandle; generation: number; job: Job; timer: unknown }
  | { phase: 'unavailable' };

type ParseEnd = 'out_of_time' | 'watchdog';

export class MarkdownService {
  private state: WorkerState = { phase: 'none' };
  private generation = 0;
  private startTimeouts = 0;
  private nextJobId = 0;
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly jobs = new Map<string, Job>();
  private queue: Job[] = [];
  private readonly results = new Map<string, Remembered>();
  private rememberedBytes = 0;
  private readonly stoppedSources = new Set<string>();
  private readonly deps: MarkdownServiceDeps;

  constructor(deps: MarkdownServiceDeps) {
    this.deps = deps;
  }

  drawing(source: string): Drawing {
    if (source.length > MAX_MARKDOWN_CHARS) return PLAIN;
    const remembered = this.results.get(source);
    if (remembered !== undefined) return remembered.drawing;
    if (this.stoppedSources.has(source) || this.state.phase === 'unavailable') return PLAIN;
    return this.jobs.get(source)?.status === 'dropped' ? PLAIN : PENDING;
  }

  watch(source: string, place: MarkdownPlace, onChange: () => void): () => void {
    const watching = this.watchers.get(source) ?? new Set();
    watching.add(onChange);
    this.watchers.set(source, watching);
    if (this.drawing(source) === PENDING) this.request(source, place);
    else this.touchResult(source);
    return () => this.unwatch(source, onChange);
  }

  retryNotDrawn(source: string, place: MarkdownPlace): void {
    if (this.drawing(source).status !== 'plain' || this.state.phase === 'unavailable' || source.length > MAX_MARKDOWN_CHARS) return;
    this.forgetResult(source);
    this.stoppedSources.delete(source);
    this.jobs.delete(source);
    if (!this.watchers.has(source)) return;
    this.request(source, place);
    this.notify(source);
  }

  private request(source: string, place: MarkdownPlace): void {
    const job = this.jobs.get(source) ?? this.newJob(source, place);
    if (place === 'artifact') job.place = 'artifact';
    if (job.status === 'queued' && !this.admitted(job)) this.drop(job);
    this.dispatch();
  }

  private newJob(source: string, place: MarkdownPlace): Job {
    const job: Job = { id: ++this.nextJobId, source, place, queuedAt: this.deps.now(), attempts: 0, status: 'queued' };
    this.jobs.set(source, job);
    return job;
  }

  private admitted(job: Job): boolean {
    if (this.queue.includes(job)) return true;
    while (!this.fits(job)) {
      const evictable = job.place === 'artifact' ? this.queue.find((queued) => queued.place === 'chat') : undefined;
      if (evictable === undefined) return false;
      this.drop(evictable);
    }
    this.queue.push(job);
    return true;
  }

  private fits(job: Job): boolean {
    const queuedChars = this.queue.reduce((sum, queued) => sum + queued.source.length, 0);
    return this.queue.length < QUEUED_JOB_LIMIT && queuedChars + job.source.length <= QUEUED_CHAR_LIMIT;
  }

  private drop(job: Job): void {
    this.queue = this.queue.filter((queued) => queued !== job);
    job.status = 'dropped';
    this.deps.report('markdown.dropped', { chars: job.source.length, place: job.place });
    this.notify(job.source);
  }

  private unwatch(source: string, onChange: () => void): void {
    const watching = this.watchers.get(source);
    watching?.delete(onChange);
    if (watching === undefined || watching.size > 0) return;
    this.watchers.delete(source);
    const job = this.jobs.get(source);
    if (job === undefined || job.status === 'parsing') return;
    this.jobs.delete(source);
    this.queue = this.queue.filter((queued) => queued !== job);
  }

  private dispatch(): void {
    if (this.queue.length === 0) return;
    if (this.state.phase === 'none') {
      this.startWorker();
      return;
    }
    if (this.state.phase !== 'ready') return;
    const job = this.nextJob();
    this.queue = this.queue.filter((queued) => queued !== job);
    job.status = 'parsing';
    job.attempts += 1;
    const { handle, generation } = this.state;
    const timer = this.deps.setTimer(() => this.watchdogExpired(generation, job), PARSE_WATCHDOG_MS);
    this.state = { phase: 'parsing', handle, generation, job, timer };
    handle.post({ id: job.id, source: job.source });
  }

  private nextJob(): Job {
    const now = this.deps.now();
    const newest = (jobs: Job[]) => jobs.reduce((best, job) => (job.id > best.id ? job : best));
    const oldest = (jobs: Job[]) => jobs.reduce((best, job) => (job.id < best.id ? job : best));
    const artifacts = this.queue.filter((job) => job.place === 'artifact');
    if (artifacts.length > 0) return newest(artifacts);
    const aged = this.queue.filter((job) => now - job.queuedAt >= WAIT_BEFORE_AGING_MS);
    return aged.length > 0 ? oldest(aged) : newest(this.queue);
  }

  private startWorker(): void {
    const generation = ++this.generation;
    let handle: WorkerHandle;
    try {
      handle = this.deps.startWorker({ message: (data) => this.received(generation, data), failed: (reason) => this.workerFailed(generation, reason) });
    } catch (error) {
      this.giveUp('worker_not_constructed', { message: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = this.deps.setTimer(() => this.startTimedOut(generation), WORKER_START_LIMIT_MS);
    this.state = { phase: 'starting', handle, generation, timer };
  }

  private received(generation: number, data: unknown): void {
    const state = this.state;
    if (!('generation' in state) || state.generation !== generation) return;
    if (state.phase === 'starting' && isReadyReply(data)) {
      this.deps.clearTimer(state.timer);
      this.startTimeouts = 0;
      this.state = { phase: 'ready', handle: state.handle, generation };
      this.dispatch();
      return;
    }
    if (state.phase !== 'parsing' || !isParsedReply(data) || data.id !== state.job.id) return;
    this.deps.clearTimer(state.timer);
    this.state = { phase: 'ready', handle: state.handle, generation };
    if (data.parse.kind === 'out_of_time') this.retryOrStop(state.job, 'out_of_time');
    else this.settleResult(state.job, data.parse);
    this.dispatch();
  }

  private settleResult(job: Job, parse: { kind: unknown; tree?: unknown }): void {
    const accepted = parse.kind === 'drawn' ? acceptedTree(parse.tree, job.source.length) : null;
    if (accepted === null && parse.kind !== 'refused') this.deps.report('markdown.tree_refused', { chars: job.source.length });
    const sourceBytes = BYTES_PER_CHAR * job.source.length;
    const remembered: Remembered =
      accepted === null
        ? { drawing: PLAIN, bytes: sourceBytes }
        : { drawing: { status: 'drawn', tree: accepted.tree }, bytes: sourceBytes + treeBytes(accepted) };
    this.jobs.delete(job.source);
    this.rememberResult(job.source, remembered);
    this.notify(job.source);
  }

  private watchdogExpired(generation: number, job: Job): void {
    const state = this.state;
    if (state.phase !== 'parsing' || state.generation !== generation || state.job !== job) return;
    const grace = this.deps.setTimer(() => this.stopParse(generation, job), 0);
    this.state = { ...state, timer: grace };
  }

  private stopParse(generation: number, job: Job): void {
    const state = this.state;
    if (state.phase !== 'parsing' || state.generation !== generation || state.job !== job) return;
    state.handle.terminate();
    this.state = { phase: 'none' };
    this.deps.report('markdown.parse_stopped', { chars: job.source.length, afterMs: PARSE_WATCHDOG_MS, attempt: job.attempts });
    this.retryOrStop(job, 'watchdog');
    this.dispatch();
  }

  private retryOrStop(job: Job, end: ParseEnd): void {
    if (job.attempts < PARSE_ATTEMPTS && this.watchers.has(job.source)) {
      job.status = 'queued';
      if (!this.admitted(job)) this.drop(job);
      return;
    }
    this.jobs.delete(job.source);
    if (job.attempts < PARSE_ATTEMPTS) return;
    this.deps.report('markdown.not_drawn', { chars: job.source.length, end, attempts: job.attempts });
    this.rememberStopped(job.source);
    this.notify(job.source);
  }

  private workerFailed(generation: number, reason: WorkerFailure): void {
    const state = this.state;
    if (!('generation' in state) || state.generation !== generation) return;
    if (state.phase === 'starting') {
      this.giveUp('worker_failed_to_start', { reason });
      return;
    }
    if (state.phase === 'parsing') this.deps.clearTimer(state.timer);
    state.handle.terminate();
    this.state = { phase: 'none' };
    this.deps.report('markdown.worker_failed', { reason, chars: state.phase === 'parsing' ? state.job.source.length : 0 });
    if (state.phase === 'parsing') {
      this.jobs.delete(state.job.source);
      this.rememberStopped(state.job.source);
      this.notify(state.job.source);
    }
    this.dispatch();
  }

  private startTimedOut(generation: number): void {
    const state = this.state;
    if (state.phase !== 'starting' || state.generation !== generation) return;
    const grace = this.deps.setTimer(() => this.restartOrGiveUp(generation), 0);
    this.state = { ...state, timer: grace };
  }

  private restartOrGiveUp(generation: number): void {
    const state = this.state;
    if (state.phase !== 'starting' || state.generation !== generation) return;
    this.startTimeouts += 1;
    if (this.startTimeouts >= WORKER_START_ATTEMPTS) {
      this.giveUp('worker_start_timed_out', { afterMs: WORKER_START_LIMIT_MS, attempts: this.startTimeouts });
      return;
    }
    state.handle.terminate();
    this.state = { phase: 'none' };
    this.deps.report('markdown.worker_start_retried', { afterMs: WORKER_START_LIMIT_MS, attempt: this.startTimeouts });
    this.dispatch();
  }

  private giveUp(event: string, detail: Record<string, unknown>): void {
    const state = this.state;
    if (state.phase === 'starting' || state.phase === 'parsing') this.deps.clearTimer(state.timer);
    if ('handle' in state) state.handle.terminate();
    this.state = { phase: 'unavailable' };
    this.deps.report(`markdown.${event}`, detail);
    this.jobs.clear();
    this.queue = [];
    for (const source of [...this.watchers.keys()]) this.notify(source);
  }

  private notify(source: string): void {
    for (const onChange of [...(this.watchers.get(source) ?? [])]) onChange();
  }

  private rememberResult(source: string, remembered: Remembered): void {
    this.forgetResult(source);
    this.results.set(source, remembered);
    this.rememberedBytes += remembered.bytes;
    for (const candidate of [...this.results.keys()]) {
      if (this.results.size <= REMEMBERED_RESULTS && this.rememberedBytes <= REMEMBERED_RESULT_BYTES) return;
      if (!this.watchers.has(candidate)) this.forgetResult(candidate);
    }
  }

  private forgetResult(source: string): void {
    const remembered = this.results.get(source);
    if (remembered === undefined) return;
    this.results.delete(source);
    this.rememberedBytes -= remembered.bytes;
  }

  private touchResult(source: string): void {
    const remembered = this.results.get(source);
    if (remembered === undefined) return;
    this.results.delete(source);
    this.results.set(source, remembered);
  }

  private rememberStopped(source: string): void {
    this.stoppedSources.add(source);
    for (const candidate of [...this.stoppedSources]) {
      if (this.stoppedSources.size <= REMEMBERED_STOPPED_SOURCES) return;
      if (!this.watchers.has(candidate)) this.stoppedSources.delete(candidate);
    }
  }
}

export function treeBytes(tree: AcceptedTree): number {
  return BYTES_PER_PARENT_NODE * tree.parents + BYTES_PER_LEAF_NODE * (tree.nodes - tree.parents) + BYTES_PER_CHAR * tree.textChars;
}

function isReadyReply(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === 'ready';
}

function isParsedReply(data: unknown): data is { kind: 'parsed'; id: number; parse: { kind: unknown; tree?: unknown } } {
  if (typeof data !== 'object' || data === null) return false;
  const reply = data as { kind?: unknown; id?: unknown; parse?: unknown };
  return reply.kind === 'parsed' && typeof reply.id === 'number' && typeof reply.parse === 'object' && reply.parse !== null;
}
