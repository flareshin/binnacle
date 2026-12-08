import { parseMarkdown } from '../../src/renderer/chat/markdown.ts';
import { MarkdownService, type MarkdownPlace, type MarkdownRequest, type WorkerEvents, type WorkerFailure, type WorkerHandle } from '../../src/renderer/chat/markdownService.ts';

const NO_DEADLINE = () => 0;

export class FakeMarkdownWorker implements WorkerHandle {
  readonly posted: MarkdownRequest[] = [];
  answered = 0;
  terminated = false;
  readonly events: WorkerEvents;

  constructor(events: WorkerEvents) {
    this.events = events;
  }

  post(request: MarkdownRequest): void {
    this.posted.push(request);
  }

  terminate(): void {
    this.terminated = true;
  }

  ready(): void {
    this.events.message({ kind: 'ready' });
  }

  unanswered(): MarkdownRequest | undefined {
    return this.posted[this.answered];
  }

  answer(parse: unknown = parseMarkdown(this.unanswered()!.source, NO_DEADLINE)): void {
    const request = this.posted[this.answered++]!;
    this.events.message({ kind: 'parsed', id: request.id, parse });
  }

  answerTree(tree: unknown): void {
    this.answer({ kind: 'drawn', tree });
  }

  fail(reason: WorkerFailure): void {
    this.events.failed(reason);
  }
}

export class FakeTimers {
  now = 0;
  private nextId = 0;
  private readonly due = new Map<number, { at: number; run: () => void }>();

  set(run: () => void, ms: number): number {
    this.due.set(++this.nextId, { at: this.now + ms, run });
    return this.nextId;
  }

  clear(timer: unknown): void {
    this.due.delete(timer as number);
  }

  advance(ms: number): void {
    const until = this.now + ms;
    const setBefore = this.nextId;
    for (;;) {
      const next = [...this.due.entries()].filter(([id, timer]) => id <= setBefore && timer.at <= until).sort(([a, first], [b, second]) => first.at - second.at || a - b)[0];
      if (next === undefined) break;
      this.due.delete(next[0]);
      this.now = next[1].at;
      next[1].run();
    }
    this.now = until;
  }
}

export interface MarkdownHarness {
  service: MarkdownService;
  workers: FakeMarkdownWorker[];
  timers: FakeTimers;
  reports: Array<{ event: string; detail: Record<string, unknown> }>;
  latest(): FakeMarkdownWorker;
}

export function markdownHarness(startWorker?: (events: WorkerEvents) => FakeMarkdownWorker): MarkdownHarness {
  const workers: FakeMarkdownWorker[] = [];
  const timers = new FakeTimers();
  const reports: MarkdownHarness['reports'] = [];
  const service = new MarkdownService({
    startWorker: (events) => {
      const worker = startWorker ? startWorker(events) : new FakeMarkdownWorker(events);
      workers.push(worker);
      return worker;
    },
    setTimer: (run, ms) => timers.set(run, ms),
    clearTimer: (timer) => timers.clear(timer),
    now: () => timers.now,
    report: (event, detail) => reports.push({ event, detail }),
  });
  return { service, workers, timers, reports, latest: () => workers.at(-1)! };
}

export function settledMarkdownService(sources: readonly string[], place: MarkdownPlace = 'artifact'): MarkdownService {
  const harness = markdownHarness();
  for (const source of sources) harness.service.watch(source, place, () => {});
  let readied = 0;
  for (;;) {
    if (harness.workers.length > readied) {
      readied = harness.workers.length;
      harness.latest().ready();
      continue;
    }
    if (harness.workers.length === 0 || harness.latest().unanswered() === undefined) break;
    harness.latest().answer();
  }
  return harness.service;
}
