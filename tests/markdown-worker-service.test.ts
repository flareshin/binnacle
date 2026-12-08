import assert from 'node:assert/strict';
import test from 'node:test';
import { markdownTree } from '../src/renderer/chat/markdown.ts';
import { acceptedTree, MAX_MARKDOWN_CHARS, MAX_TREE_DEPTH, MAX_TREE_NODES, treeTextLimit } from '../src/renderer/chat/markdownNodes.ts';
import {
  BYTES_PER_CHAR,
  BYTES_PER_LEAF_NODE,
  BYTES_PER_PARENT_NODE,
  PARSE_ATTEMPTS,
  PARSE_WATCHDOG_MS,
  QUEUED_CHAR_LIMIT,
  QUEUED_JOB_LIMIT,
  REMEMBERED_RESULT_BYTES,
  REMEMBERED_RESULTS,
  REMEMBERED_STOPPED_SOURCES,
  WAIT_BEFORE_AGING_MS,
  WORKER_START_ATTEMPTS,
  WORKER_START_LIMIT_MS,
  treeBytes,
  type Drawing,
} from '../src/renderer/chat/markdownService.ts';
import { FakeMarkdownWorker, markdownHarness } from './helpers/fakeMarkdownWorker.ts';

const NO_DEADLINE = () => 0;
const ORDINARY = '# Report\n\nTests **pass** with `npm test`.\n\n- one\n- two\n';
const OTHER = 'Second *message*.';
const PLAIN: Drawing = { status: 'plain' };
const PENDING: Drawing = { status: 'pending' };
const STOP_AFTER_MS = PARSE_WATCHDOG_MS;

function drawn(source: string): Drawing {
  return { status: 'drawn', tree: markdownTree(source, NO_DEADLINE)! };
}

function counter() {
  const counted = { calls: 0, notify: () => counted.calls++ };
  return counted;
}

test('a source is drawn from the worker answer for that same source, its watchers are told, and every later watcher reuses the one result', () => {
  const { service, workers, latest } = markdownHarness();
  const first = counter();
  service.watch(ORDINARY, 'chat', first.notify);
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
  assert.equal(workers.length, 1);
  assert.equal(latest().posted.length, 0, 'nothing is sent before the worker says it is ready');
  latest().ready();
  assert.deepEqual(latest().posted.map((request) => request.source), [ORDINARY]);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
  assert.equal(first.calls, 1);
  const again = service.watch(ORDINARY, 'artifact', () => {});
  again();
  assert.equal(latest().posted.length, 1, 'a remount or a second card with the same text does not parse again');
  assert.equal(service.drawing(ORDINARY), service.drawing(ORDINARY));
});

test('two cards waiting on the same text share one parse', () => {
  const { service, latest } = markdownHarness();
  const first = counter();
  const second = counter();
  service.watch(ORDINARY, 'chat', first.notify);
  service.watch(ORDINARY, 'chat', second.notify);
  latest().ready();
  assert.equal(latest().posted.length, 1);
  latest().answer();
  assert.deepEqual([first.calls, second.calls], [1, 1]);
});

test('an answer that names another request, or comes from a worker already replaced, is ignored', () => {
  const { service, workers, timers, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  const stopped = latest();
  const stoppedRequest = stopped.unanswered()!;
  timers.advance(STOP_AFTER_MS);
  timers.advance(0);
  assert.equal(stopped.terminated, true);
  service.watch(OTHER, 'chat', () => {});
  assert.equal(workers.length, 2);
  latest().ready();
  stopped.events.message({ kind: 'parsed', id: stoppedRequest.id, parse: { kind: 'drawn', tree: [{ tag: 'p', children: [{ tag: 'text', text: 'late' }] }] } });
  stopped.events.message({ kind: 'parsed', id: latest().unanswered()!.id, parse: { kind: 'drawn', tree: [{ tag: 'p', children: [{ tag: 'text', text: 'wrong worker' }] }] } });
  latest().events.message({ kind: 'parsed', id: latest().unanswered()!.id + 100, parse: { kind: 'drawn', tree: [{ tag: 'hr' }] } });
  assert.deepEqual(service.drawing(OTHER), PENDING);
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
  latest().answer();
  assert.deepEqual(service.drawing(OTHER), drawn(OTHER));
});

test('a card that unmounts or changes its text before its turn takes its job out of the queue', () => {
  const { service, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  const stopWatching = service.watch(OTHER, 'chat', () => {});
  stopWatching();
  latest().answer();
  assert.deepEqual(latest().posted.map((request) => request.source), [ORDINARY]);
  assert.deepEqual(service.drawing(OTHER), PENDING, 'nothing is remembered for a job that never ran');
});

test('a parse already running when its card unmounts finishes, and its result is kept for a remount', () => {
  const { service, latest } = markdownHarness();
  const stopWatching = service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  stopWatching();
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test(`a worker that does not answer within ${PARSE_WATCHDOG_MS} ms is terminated and a fresh worker takes the next job; the stopped text is tried once more, and after a second stop it is plain and not parsed again in this window`, () => {
  const { service, workers, timers, reports, latest } = markdownHarness();
  const hung = counter();
  service.watch(ORDINARY, 'chat', hung.notify);
  latest().ready();
  service.watch(OTHER, 'chat', () => {});
  timers.advance(STOP_AFTER_MS - 1);
  assert.equal(workers[0]!.terminated, false);
  timers.advance(1);
  timers.advance(0);
  assert.equal(workers[0]!.terminated, true);
  assert.deepEqual(service.drawing(ORDINARY), PENDING, 'one stop is not remembered: the next worker may be warm');
  assert.deepEqual(reports.at(-1), { event: 'markdown.parse_stopped', detail: { chars: ORDINARY.length, afterMs: PARSE_WATCHDOG_MS, attempt: 1 } });
  assert.equal(workers.length, 2);
  latest().ready();
  assert.deepEqual(latest().posted.map((request) => request.source), [OTHER]);
  latest().answer();
  assert.deepEqual(service.drawing(OTHER), drawn(OTHER));
  assert.deepEqual(latest().posted.map((request) => request.source), [OTHER, ORDINARY]);
  timers.advance(STOP_AFTER_MS);
  timers.advance(0);
  assert.equal(workers[1]!.terminated, true);
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  assert.equal(hung.calls, 1);
  assert.deepEqual(reports.at(-1), { event: 'markdown.not_drawn', detail: { chars: ORDINARY.length, end: 'watchdog', attempts: 2 } });
  const remount = counter();
  service.watch(ORDINARY, 'artifact', remount.notify);
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  assert.equal(workers.length, 2);
});

test('the watchdog starts when a job is sent to a ready worker, not while the job waits', () => {
  const { service, timers, workers, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  timers.advance(WORKER_START_LIMIT_MS - 1);
  latest().ready();
  timers.advance(STOP_AFTER_MS - 1);
  latest().answer();
  timers.advance(STOP_AFTER_MS * 2);
  assert.equal(workers[0]!.terminated, false);
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test('a ready message that arrives in the same turn as the start limit still starts the worker, as after a stalled window', () => {
  const { service, timers, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  timers.advance(WORKER_START_LIMIT_MS);
  latest().ready();
  timers.advance(0);
  assert.equal(latest().terminated, false);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test('an answer that arrives in the same turn as the watchdog still wins, because the watchdog yields once before it terminates', () => {
  const { service, timers, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  timers.advance(STOP_AFTER_MS);
  latest().answer();
  timers.advance(0);
  assert.equal(latest().terminated, false);
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test('a worker that cannot be constructed leaves every document as plain text, and no other parser draws it', () => {
  const { service, reports } = markdownHarness(() => {
    throw new Error('Refused to create a worker');
  });
  const notified = counter();
  service.watch(ORDINARY, 'artifact', notified.notify);
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  assert.equal(notified.calls, 1);
  assert.deepEqual(reports, [{ event: 'markdown.worker_not_constructed', detail: { message: 'Refused to create a worker' } }]);
  service.watch(OTHER, 'chat', () => {});
  assert.deepEqual(service.drawing(OTHER), PLAIN);
});

test('an error or message error before the worker is ready gives up on drawing for the window', () => {
  for (const fail of [(worker: FakeMarkdownWorker) => worker.fail('error'), (worker: FakeMarkdownWorker) => worker.fail('messageerror')]) {
    const { service, workers, latest } = markdownHarness();
    service.watch(ORDINARY, 'chat', () => {});
    fail(latest());
    assert.equal(latest().terminated, true);
    assert.deepEqual(service.drawing(ORDINARY), PLAIN);
    service.watch(OTHER, 'chat', () => {});
    assert.equal(workers.length, 1);
    assert.deepEqual(service.drawing(OTHER), PLAIN);
  }
});

test(`a worker that does not say it is ready within ${WORKER_START_LIMIT_MS / 1000} s is replaced, and after ${WORKER_START_ATTEMPTS} such starts in a row drawing is given up for the window`, () => {
  const { service, workers, timers, reports, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  for (let attempt = 1; attempt < WORKER_START_ATTEMPTS; attempt++) {
    timers.advance(WORKER_START_LIMIT_MS);
    assert.equal(latest().terminated, false, 'the start limit yields one turn first');
    timers.advance(0);
    assert.equal(workers.at(-2)!.terminated, true);
    assert.equal(workers.length, attempt + 1);
    assert.deepEqual(reports.at(-1), { event: 'markdown.worker_start_retried', detail: { afterMs: WORKER_START_LIMIT_MS, attempt } });
    assert.deepEqual(service.drawing(ORDINARY), PENDING);
  }
  timers.advance(WORKER_START_LIMIT_MS);
  timers.advance(0);
  assert.equal(latest().terminated, true);
  assert.equal(workers.length, WORKER_START_ATTEMPTS);
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  assert.deepEqual(reports.at(-1), { event: 'markdown.worker_start_timed_out', detail: { afterMs: WORKER_START_LIMIT_MS, attempts: WORKER_START_ATTEMPTS } });
  latest().ready();
  assert.equal(latest().posted.length, 0);
});

test('a worker that starts after one slow start resets the count, so a later slow start is retried again', () => {
  const { service, workers, timers, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  timers.advance(WORKER_START_LIMIT_MS);
  timers.advance(0);
  latest().ready();
  latest().fail('error');
  service.watch(OTHER, 'chat', () => {});
  for (let attempt = 1; attempt < WORKER_START_ATTEMPTS; attempt++) {
    timers.advance(WORKER_START_LIMIT_MS);
    timers.advance(0);
  }
  assert.deepEqual(service.drawing(OTHER), PENDING);
  latest().ready();
  latest().answer();
  assert.deepEqual(service.drawing(OTHER), drawn(OTHER));
  assert.equal(workers.length, 2 + 1 + (WORKER_START_ATTEMPTS - 1));
});

test('a result or a stopped text that a mounted card still shows is never forgotten, however many others come after it', () => {
  const { service, timers, latest } = markdownHarness();
  service.watch(ORDINARY, 'artifact', () => {});
  latest().ready();
  latest().answer();
  const stopTwice = () => {
    for (let attempt = 1; attempt <= PARSE_ATTEMPTS; attempt++) {
      if (latest().unanswered() === undefined) latest().ready();
      timers.advance(STOP_AFTER_MS);
      timers.advance(0);
    }
  };
  service.watch('stopped text', 'chat', () => {});
  stopTwice();
  const passBy = (source: string, outcome: 'answered' | 'stopped') => {
    const stopWatching = service.watch(source, 'chat', () => {});
    if (outcome === 'answered') {
      if (latest().unanswered()?.source !== source) latest().ready();
      latest().answer();
    } else stopTwice();
    stopWatching();
  };
  const answered = Array.from({ length: REMEMBERED_RESULTS + 10 }, (_, index) => `answered ${index}`);
  const stopped = Array.from({ length: REMEMBERED_STOPPED_SOURCES + 10 }, (_, index) => `stopped ${index}`);
  for (const source of answered) passBy(source, 'answered');
  for (const source of stopped) passBy(source, 'stopped');
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
  assert.deepEqual(service.drawing('stopped text'), PLAIN);
  assert.deepEqual(service.drawing(answered[0]!), PENDING, 'a result nobody shows is forgotten past the bound');
  assert.deepEqual(service.drawing(answered.at(-1)!), drawn(answered.at(-1)!));
  assert.deepEqual(service.drawing(stopped[0]!), PENDING, 'a stopped text nobody shows is forgotten past the bound');
  assert.deepEqual(service.drawing(stopped.at(-1)!), PLAIN);
});

test('a second card on a text dropped from a full queue stays plain after the first card leaves, and the text is asked for again once no card shows it', () => {
  const { service, latest } = markdownHarness();
  service.watch('running', 'chat', () => {});
  latest().ready();
  for (let index = 0; index < QUEUED_JOB_LIMIT; index++) service.watch(`queued ${index}`, 'chat', () => {});
  const first = service.watch('over', 'chat', () => {});
  const second = service.watch('over', 'chat', () => {});
  assert.deepEqual(service.drawing('over'), PLAIN);
  first();
  assert.deepEqual(service.drawing('over'), PLAIN);
  second();
  assert.deepEqual(service.drawing('over'), PENDING);
});

test('an error or message error while a document is parsed makes that document plain, remembered as stopped, and a fresh worker carries on', () => {
  for (const reason of ['error', 'messageerror'] as const) {
    const { service, workers, reports, latest } = markdownHarness();
    service.watch(ORDINARY, 'chat', () => {});
    latest().ready();
    service.watch(OTHER, 'chat', () => {});
    latest().fail(reason);
    assert.equal(workers[0]!.terminated, true);
    assert.deepEqual(service.drawing(ORDINARY), PLAIN);
    assert.deepEqual(reports.at(-1), { event: 'markdown.worker_failed', detail: { reason, chars: ORDINARY.length } });
    assert.equal(workers.length, 2);
    latest().ready();
    latest().answer();
    assert.deepEqual(service.drawing(OTHER), drawn(OTHER));
    service.watch(ORDINARY, 'chat', () => {});
    assert.equal(latest().posted.length, 1);
  }
});

test('a flood of 500 hostile messages keeps at most the queue limit waiting, the rest are plain at once, and a newly opened artifact is the next job sent after one watchdog', () => {
  const { service, timers, latest } = markdownHarness();
  const flood = Array.from({ length: 500 }, (_, index) => `${'> > a\nb\n>\n'.repeat(10)}${index}`);
  service.watch(flood[0]!, 'chat', () => {});
  latest().ready();
  for (const source of flood.slice(1)) service.watch(source, 'chat', () => {});
  const waiting = flood.filter((source) => service.drawing(source).status === 'pending');
  assert.equal(waiting.length, QUEUED_JOB_LIMIT + 1);
  assert.deepEqual(service.drawing(flood.at(-1)!), PLAIN);
  service.watch(ORDINARY, 'artifact', () => {});
  assert.deepEqual(service.drawing(ORDINARY), PENDING, 'an artifact takes the place of a waiting message rather than being turned away');
  timers.advance(STOP_AFTER_MS);
  timers.advance(0);
  latest().ready();
  assert.equal(latest().unanswered()!.source, ORDINARY);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test(`queued text is capped at ${QUEUED_CHAR_LIMIT / 1024} KiB: a message past it is plain at once, and its next mount asks again`, () => {
  const { service, latest } = markdownHarness();
  const big = (index: number) => `${index} ${'word '.repeat(MAX_MARKDOWN_CHARS / 5 - 2)}`;
  service.watch(big(0), 'chat', () => {});
  latest().ready();
  const fitting = Math.floor(QUEUED_CHAR_LIMIT / big(1).length);
  for (let index = 1; index <= fitting; index++) service.watch(big(index), 'chat', () => {});
  const over = big(fitting + 1);
  const dropped = counter();
  const stopWatching = service.watch(over, 'chat', dropped.notify);
  assert.deepEqual(service.drawing(big(fitting)), PENDING);
  assert.deepEqual(service.drawing(over), PLAIN);
  assert.equal(dropped.calls, 1);
  stopWatching();
  assert.deepEqual(service.drawing(over), PENDING, 'a dropped job is not remembered as refused');
});

test('waiting messages go newest first, and one that has waited past the aging limit goes before newer ones', () => {
  const { service, timers, latest } = markdownHarness();
  const step = STOP_AFTER_MS - 100;
  service.watch('running', 'chat', () => {});
  latest().ready();
  service.watch('old', 'chat', () => {});
  service.watch('middle', 'chat', () => {});
  service.watch('new', 'chat', () => {});
  latest().answer();
  assert.equal(latest().unanswered()!.source, 'new');
  const sent: string[] = [];
  for (let index = 0; timers.now + step < WAIT_BEFORE_AGING_MS; index++) {
    timers.advance(step);
    service.watch(`newer ${index}`, 'chat', () => {});
    latest().answer();
    sent.push(latest().unanswered()!.source);
  }
  assert.deepEqual(sent, sent.map((_, index) => `newer ${index}`));
  timers.advance(step);
  service.watch('newest', 'chat', () => {});
  latest().answer();
  assert.ok(timers.now >= WAIT_BEFORE_AGING_MS);
  assert.equal(latest().unanswered()!.source, 'old');
  latest().answer();
  assert.equal(latest().unanswered()!.source, 'middle');
  latest().answer();
  assert.equal(latest().unanswered()!.source, 'newest');
});

test('markdown longer than the drawing limit is plain without being sent to the worker', () => {
  const { service, workers } = markdownHarness();
  const long = 'a'.repeat(MAX_MARKDOWN_CHARS + 1);
  service.watch(long, 'artifact', () => {});
  assert.deepEqual(service.drawing(long), PLAIN);
  assert.equal(workers.length, 0);
});

test('a tree the worker sends back is drawn only if it has the drawn shape and stays within the node and depth bounds', () => {
  const { service, reports, latest } = markdownHarness();
  const answers: Array<[string, unknown]> = [
    ['not a list', { tag: 'p' }],
    ['unknown tag', [{ tag: 'script', children: [] }]],
    ['text without text', [{ tag: 'text' }]],
    ['children not a list', [{ tag: 'p', children: 'x' }]],
    ['too many nodes', Array.from({ length: MAX_TREE_NODES + 1 }, () => ({ tag: 'hr' }))],
    ['too deep', Array.from({ length: MAX_TREE_DEPTH }).reduce<unknown>((inner) => [{ tag: 'blockquote', children: inner }], [{ tag: 'hr' }])],
    ['too much text', [{ tag: 'p', children: [{ tag: 'text', text: 'x'.repeat(treeTextLimit('too much text'.length) + 1) }] }]],
  ];
  const answerFor = new Map(answers);
  for (const [source] of answers) service.watch(source, 'chat', () => {});
  service.watch('unknown outcome', 'chat', () => {});
  latest().ready();
  for (let request = latest().unanswered(); request !== undefined; request = latest().unanswered()) {
    if (request.source === 'unknown outcome') latest().answer({ kind: 'drawn later' });
    else latest().answerTree(answerFor.get(request.source));
    assert.deepEqual(service.drawing(request.source), PLAIN, request.source);
  }
  assert.equal(reports.filter((report) => report.event === 'markdown.tree_refused').length, answers.length + 1);
});

test('the deepest tree the guard lets through (a 32-deep outline, 65 levels) is inside the depth bound', () => {
  const outline = `${Array.from({ length: 32 }, (_, depth) => `${'  '.repeat(depth)}- x`).join('\n')}\n`;
  const deep = markdownTree(`${outline}\n${'> '.repeat(32)}*__~~x~~__*`, NO_DEADLINE);
  assert.notEqual(deep, null);
  assert.notEqual(acceptedTree(deep, outline.length), null);
});

test('a parse that ran out of time is sent once more, drawn if the second parse finishes, and remembered as plain only after the second runs out too', () => {
  const { service, reports, latest } = markdownHarness();
  service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  latest().answer({ kind: 'out_of_time' });
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
  assert.deepEqual(latest().posted.map((request) => request.source), [ORDINARY, ORDINARY]);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
  service.watch(OTHER, 'chat', () => {});
  latest().answer({ kind: 'out_of_time' });
  latest().answer({ kind: 'out_of_time' });
  assert.deepEqual(service.drawing(OTHER), PLAIN);
  assert.deepEqual(reports.at(-1), { event: 'markdown.not_drawn', detail: { chars: OTHER.length, end: 'out_of_time', attempts: PARSE_ATTEMPTS } });
  service.watch(OTHER, 'chat', () => {});
  assert.equal(latest().unanswered(), undefined);
});

test('a refused shape is remembered at once, without a second parse', () => {
  const { service, latest } = markdownHarness();
  service.watch('_a'.repeat(60), 'chat', () => {});
  latest().ready();
  latest().answer();
  assert.deepEqual(service.drawing('_a'.repeat(60)), PLAIN);
  assert.equal(latest().posted.length, 1);
});

test('a stopped parse nobody shows any more is forgotten rather than remembered as plain', () => {
  const { service, timers, latest } = markdownHarness();
  const stopWatching = service.watch(ORDINARY, 'chat', () => {});
  latest().ready();
  stopWatching();
  timers.advance(STOP_AFTER_MS);
  timers.advance(0);
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
});

test('asking again for a text shown as plain (Refresh of an open artifact) parses it afresh; a drawn text is left as it is', () => {
  const { service, latest } = markdownHarness();
  const notified = counter();
  service.watch(ORDINARY, 'artifact', notified.notify);
  latest().ready();
  latest().answer({ kind: 'out_of_time' });
  latest().answer({ kind: 'out_of_time' });
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  service.retryNotDrawn(ORDINARY, 'artifact');
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
  assert.equal(notified.calls, 2);
  assert.equal(latest().unanswered()?.source, ORDINARY);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
  service.retryNotDrawn(ORDINARY, 'artifact');
  assert.equal(latest().unanswered(), undefined);
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});

test('a tree is weighed at 150 bytes per parent node, 85 per leaf and 2 per character of text, from copies measured in node (137 to 146 bytes per node for nested trees, 83 to 113 for flat ones)', () => {
  assert.deepEqual([BYTES_PER_PARENT_NODE, BYTES_PER_LEAF_NODE, BYTES_PER_CHAR], [150, 85, 2]);
  const accepted = acceptedTree([{ tag: 'p', children: [{ tag: 'text', text: 'ab' }, { tag: 'br' }] }, { tag: 'hr' }], 10)!;
  assert.deepEqual([accepted.nodes, accepted.parents, accepted.textChars], [4, 1, 2]);
  assert.equal(treeBytes(accepted), 150 + 3 * 85 + 2 * 2);
});

test(`remembered results are weighed by their tree, not their text, and kept under ${REMEMBERED_RESULT_BYTES / 1024 / 1024} MiB unless a mounted card shows them`, () => {
  const { service, latest } = markdownHarness();
  const paragraphs = 10_000;
  const tree = () => Array.from({ length: paragraphs }, () => ({ tag: 'p', children: [{ tag: 'hr' }] }));
  const big = (index: number) => `big ${index}`;
  const weight = BYTES_PER_CHAR * big(10).length + BYTES_PER_PARENT_NODE * paragraphs + BYTES_PER_LEAF_NODE * paragraphs;
  const fitting = Math.floor(REMEMBERED_RESULT_BYTES / weight);
  const shown = big(0);
  service.watch(shown, 'chat', () => {});
  latest().ready();
  latest().answerTree(tree());
  const sources = Array.from({ length: fitting * 2 }, (_, index) => big(index + 1));
  for (const source of sources) {
    const stopWatching = service.watch(source, 'chat', () => {});
    latest().answerTree(tree());
    stopWatching();
  }
  const remembered = sources.filter((source) => service.drawing(source).status === 'drawn');
  assert.equal(remembered.length, fitting - 1);
  assert.deepEqual(remembered, sources.slice(-(fitting - 1)));
  assert.equal(service.drawing(shown).status, 'drawn');
});

test('asking again for a text remembered as refused forgets that answer, so the text shows as waiting, not plain, while the new parse runs', () => {
  const { service, latest } = markdownHarness();
  const notified = counter();
  service.watch(ORDINARY, 'artifact', notified.notify);
  latest().ready();
  latest().answer({ kind: 'refused' });
  assert.deepEqual(service.drawing(ORDINARY), PLAIN);
  service.retryNotDrawn(ORDINARY, 'artifact');
  assert.equal(latest().unanswered()?.source, ORDINARY);
  assert.deepEqual(service.drawing(ORDINARY), PENDING);
  assert.equal(notified.calls, 2);
  latest().answer();
  assert.deepEqual(service.drawing(ORDINARY), drawn(ORDINARY));
});
