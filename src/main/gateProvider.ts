import path from 'node:path';
import {
  approvalQueue,
  awaitsApproval,
  unreadShows,
  isChainId,
  type ChainReading,
  type CheckReading,
  type DenyReading,
  type GateSnapshot,
  type GateView,
  type GitReading,
  type ShowReading,
} from '../shared/gate.ts';
import type { RegistryRowChange } from '../shared/registryRows.ts';
import { readKeelCheck, unknownReading, type KeelRunner } from './gateCheck.ts';
import { keelCheckArgs, keelShowArgs } from './keelArgs.ts';
import { denyRows, FIRES_LOG, reviewScore, SCORES_LOG, type LogTail } from './keelLogs.ts';
import { readKeelShow, showFailureKind, type ShowResult } from './keelShow.ts';
import type { Logger } from './log.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const GATE_POLL_MS = 30_000;
const STORE_WATCH_REASON = "keel's check and show output names no evidence store path, so binnacle polls";

export interface GateWorktree {
  id: string;
  path: string;
  projectRoot: string;
}

export interface GateProviderDeps {
  runKeel: KeelRunner;
  keelPath: string | null;
  env: SpawnEnv;
  logsDir: string;
  worktrees: () => GateWorktree[];
  sessionIdsIn: (worktreeId: string) => string[];
  readLogTail: (file: string) => Promise<LogTail>;
  now: () => Date;
  log: Logger;
  notifyChanged: () => void;
  viewRead?: (view: GateView) => void;
  readGit?: (worktreePath: string) => Promise<GitReading>;
  selectedWorktreeId?: () => string | null;
  registry?: RegistryChanges;
  originKey?: (projectRoot: string) => Promise<string | null>;
}

export interface RegistryChanges {
  see: () => void;
  changesFor: (origin: string) => RegistryRowChange[];
}

export type ChainConfirmation =
  | { ok: true; chainId: string; heads: ChainReading[]; unread: UnreadRepo[] }
  | { ok: false; error: string };

export interface UnreadRepo {
  root: string;
  failure: string;
}

interface ReadSources {
  logs: LogLines;
  shows: Map<string, Promise<ShowResult>>;
  origins: Map<string, Promise<string | null>>;
}

interface LogLines {
  fires: { kind: 'unavailable'; reason: string } | { kind: 'read'; lines: string[] };
  scores: string[];
}

export class GateProvider {
  readonly #deps: GateProviderDeps;
  readonly #views = new Map<string, GateView>();
  readonly #inFlight = new Set<string>();
  readonly #readAgainReasons = new Map<string, string>();
  readonly #gitReadings = new Map<string, GitReading>();
  readonly #gitInFlight = new Set<string>();
  readonly #gitReadAgain = new Set<string>();
  readonly #abort = new AbortController();
  #leftInRound: Set<string> | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: GateProviderDeps) {
    this.#deps = deps;
  }

  snapshot(): GateSnapshot {
    const gates = this.#deps.worktrees().map((worktree) => ({ ...(this.#views.get(worktree.id) ?? unreadView(worktree.id)), git: this.#gitReadings.get(worktree.id) ?? null }));
    return { gates, queue: approvalQueue(gates), showUnread: unreadShows(gates) };
  }

  startPolling(intervalMs: number = GATE_POLL_MS): void {
    this.#deps.log('gate.store_watch', { mode: 'poll', intervalMs, reason: STORE_WATCH_REASON });
    this.#timer = setInterval(() => void this.refreshAll('poll'), intervalMs);
    void this.refreshAll('start');
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    this.#abort.abort();
  }

  async refreshAll(reason: string): Promise<void> {
    this.readSelectedGit();
    if (this.#leftInRound !== null) {
      this.#deps.log('gate.round_skipped', { reason });
      return;
    }
    const worktrees = this.#deps.worktrees();
    const leftInRound = new Set(worktrees.map((worktree) => worktree.id));
    this.#leftInRound = leftInRound;
    try {
      await this.#readRound(worktrees, leftInRound, reason);
    } finally {
      this.#leftInRound = null;
    }
  }

  async refresh(worktreeId: string, reason: string): Promise<void> {
    const worktree = this.#deps.worktrees().find((candidate) => candidate.id === worktreeId);
    if (!worktree) return;
    void this.#readGit(worktree, true);
    if (this.#inFlight.has(worktreeId)) {
      this.#readAgainReasons.set(worktreeId, reason);
      return;
    }
    this.#leftInRound?.delete(worktreeId);
    this.#showChecking([worktree]);
    await this.#read(worktree, reason, this.#readSources());
  }

  readSelectedGit(): void {
    const selectedId = this.#deps.selectedWorktreeId?.() ?? null;
    if (selectedId === null) return;
    const worktree = this.#deps.worktrees().find((candidate) => candidate.id === selectedId);
    if (worktree) void this.#readGit(worktree, false);
  }

  async #readGit(worktree: GateWorktree, readAgainAfterInFlight: boolean): Promise<void> {
    const readGit = this.#deps.readGit;
    if (!readGit) return;
    if (this.#gitInFlight.has(worktree.id)) {
      if (readAgainAfterInFlight) this.#gitReadAgain.add(worktree.id);
      return;
    }
    this.#gitInFlight.add(worktree.id);
    try {
      this.#gitReadings.set(worktree.id, await readGit(worktree.path));
    } catch (error) {
      this.#gitReadings.set(worktree.id, { kind: 'unknown', detail: error instanceof Error ? error.message : String(error) });
    } finally {
      this.#gitInFlight.delete(worktree.id);
    }
    this.#deps.notifyChanged();
    if (this.#gitReadAgain.delete(worktree.id)) void this.#readGit(worktree, true);
  }

  async confirmChain(chainId: string): Promise<ChainConfirmation> {
    const refuse = (error: string): ChainConfirmation => {
      this.#deps.log('approval.refused', { chainId, error });
      return { ok: false, error };
    };
    if (!isChainId(chainId)) return refuse('Invalid chain id');
    const entry = this.snapshot().queue.find((queued) => queued.chainId === chainId);
    if (!entry) return refuse('This chain is not in the approval queue');
    const keelPath = this.#deps.keelPath;
    if (keelPath === null) return refuse('keel not found');

    const heads: ChainReading[] = [];
    const unread: UnreadRepo[] = [];
    for (const root of new Set(this.#deps.worktrees().map((worktree) => worktree.projectRoot))) {
      const run = await this.#deps.runKeel(keelPath, keelShowArgs(root, chainId), this.#deps.env, this.#abort.signal);
      const reading = readKeelShow(run, chainId).reading;
      if (reading.kind === 'unknown') {
        unread.push({ root, failure: showFailureKind(run) });
        this.#deps.log('approval.show_unread', { chainId, root, detail: reading.detail });
      } else if (reading.chain && !heads.some((head) => head.repo === reading.repo)) {
        heads.push(reading.chain);
      }
    }
    if (!heads.some((head) => head.repo === entry.repo)) return refuse(`keel evidence show no longer lists chain ${chainId} in ${entry.repo}`);
    if (!heads.every(awaitsApproval)) return refuse(`Chain ${chainId} is no longer PASS and unapproved`);
    heads.sort((left, right) => (left.repo < right.repo ? -1 : left.repo > right.repo ? 1 : 0));
    this.#deps.log('approval.confirmed', { chainId, heads, unread });
    return { ok: true, chainId, heads, unread };
  }

  async #readRound(worktrees: readonly GateWorktree[], leftInRound: Set<string>, reason: string): Promise<void> {
    if (worktrees.length === 0) return;
    this.#showChecking(worktrees);
    const sources = await this.#readSources();
    for (const worktree of worktrees) {
      const isLeft = leftInRound.delete(worktree.id);
      if (isLeft && !this.#inFlight.has(worktree.id)) await this.#read(worktree, reason, sources);
    }
  }

  async #read(worktree: GateWorktree, reason: string, pendingSources: ReadSources | Promise<ReadSources>): Promise<void> {
    this.#inFlight.add(worktree.id);
    let view: GateView;
    try {
      const sources = await pendingSources;
      if (this.#abort.signal.aborted) return;
      view = { ...(await this.#readWorktree(worktree, sources.shows, sources.logs)), registryChanges: await this.#registryChanges(worktree, sources.origins) };
      this.#logChange(worktree, reason, view);
      this.#views.set(worktree.id, view);
    } finally {
      this.#inFlight.delete(worktree.id);
    }
    this.#deps.notifyChanged();
    this.#deps.viewRead?.(view);
    this.#readAgainWhenAsked(worktree.id);
  }

  #readAgainWhenAsked(worktreeId: string): void {
    const reason = this.#readAgainReasons.get(worktreeId);
    this.#readAgainReasons.delete(worktreeId);
    if (reason !== undefined && !this.#abort.signal.aborted) void this.refresh(worktreeId, reason);
  }

  #showChecking(worktrees: readonly GateWorktree[]): void {
    for (const worktree of worktrees) {
      this.#views.set(worktree.id, { ...(this.#views.get(worktree.id) ?? unreadView(worktree.id)), checking: true });
    }
    this.#deps.notifyChanged();
  }

  async #readSources(): Promise<ReadSources> {
    const logs = await this.#readLogs();
    this.#deps.registry?.see();
    return { logs, shows: new Map(), origins: new Map() };
  }

  async #readWorktree(worktree: GateWorktree, shows: Map<string, Promise<ShowResult>>, logs: LogLines): Promise<GateView> {
    const check = await this.#readCheck(worktree);
    const show = await this.#readShow(worktree, check, shows);
    const chain = show.kind === 'read' ? show.chain : null;
    return {
      worktreeId: worktree.id,
      git: null,
      checking: false,
      checkedAt: this.#deps.now().toISOString(),
      check,
      show,
      score: chain ? reviewScore(logs.scores, chain.headEvidenceId) : null,
      denies: this.#denies(worktree.id, logs),
      registryChanges: [],
    };
  }

  async #registryChanges(worktree: GateWorktree, origins: Map<string, Promise<string | null>>): Promise<RegistryRowChange[]> {
    const { registry, originKey } = this.#deps;
    if (!registry || !originKey) return [];
    const asked = origins.get(worktree.projectRoot) ?? originKey(worktree.projectRoot);
    origins.set(worktree.projectRoot, asked);
    const origin = await asked;
    return origin === null ? [] : registry.changesFor(origin);
  }

  async #readCheck(worktree: GateWorktree): Promise<CheckReading> {
    const keelPath = this.#deps.keelPath;
    if (keelPath === null) return unknownReading('keel not found');
    return readKeelCheck(await this.#deps.runKeel(keelPath, keelCheckArgs(worktree.path), this.#deps.env, this.#abort.signal));
  }

  async #readShow(worktree: GateWorktree, check: CheckReading, shows: Map<string, Promise<ShowResult>>): Promise<ShowReading> {
    const keelPath = this.#deps.keelPath;
    if (keelPath === null || check.kind !== 'read' || !check.gated) return { kind: 'not_read' };
    const rootRunId = this.#validRootRunId(worktree, check.rootRunId);
    const key = `${worktree.projectRoot}\0${rootRunId ?? ''}`;
    let pending = shows.get(key);
    if (!pending) {
      pending = this.#deps
        .runKeel(keelPath, keelShowArgs(worktree.path, rootRunId), this.#deps.env, this.#abort.signal)
        .then((run) => readKeelShow(run, rootRunId));
      shows.set(key, pending);
      const result = await pending;
      if (result.droppedChainIds.length > 0) {
        this.#deps.log('gate.chain_ids_dropped', { source: 'show', worktree: worktree.path, ids: result.droppedChainIds });
      }
    }
    return (await pending).reading;
  }

  #validRootRunId(worktree: GateWorktree, rootRunId: string | null): string | null {
    if (rootRunId === null || isChainId(rootRunId)) return rootRunId;
    this.#deps.log('gate.chain_ids_dropped', { source: 'check', worktree: worktree.path, ids: [rootRunId] });
    return null;
  }

  async #readLogs(): Promise<LogLines> {
    const dir = this.#deps.logsDir;
    const [fires, scores] = await Promise.all([this.#tail(path.join(dir, FIRES_LOG)), this.#tail(path.join(dir, SCORES_LOG))]);
    return { fires, scores: scores.kind === 'read' ? scores.lines : [] };
  }

  async #tail(file: string): Promise<LogLines['fires']> {
    try {
      const tail = await this.#deps.readLogTail(file);
      return { kind: 'read', lines: tail.kind === 'read' ? tail.lines : [] };
    } catch (error) {
      const reason = `${path.basename(file)} could not be read: ${error instanceof Error ? error.message : String(error)}`;
      this.#deps.log('gate.log_unreadable', { file, reason });
      return { kind: 'unavailable', reason };
    }
  }

  #denies(worktreeId: string, logs: LogLines): DenyReading {
    if (logs.fires.kind === 'unavailable') return logs.fires;
    return { kind: 'read', rows: denyRows(logs.fires.lines, new Set(this.#deps.sessionIdsIn(worktreeId))) };
  }

  #logChange(worktree: GateWorktree, reason: string, view: GateView): void {
    const previous = this.#views.get(worktree.id);
    const summary = (candidate: GateView | undefined) => JSON.stringify([candidate?.check, candidate?.show]);
    if (summary(previous) === summary(view)) return;
    this.#deps.log('gate.read', { worktree: worktree.path, reason, check: view.check, show: view.show });
  }
}

function unreadView(worktreeId: string): GateView {
  return { worktreeId, git: null, checking: false, checkedAt: null, check: null, show: { kind: 'not_read' }, score: null, denies: { kind: 'read', rows: [] }, registryChanges: [] };
}
