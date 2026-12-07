import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryBannerText } from '../src/renderer/state/memory.ts';
import { AgentMemoryReader, agentMemory, MEMORY_BUDGET_MB, memoryReport, parsePsMemoryRows, type PsMemoryRow } from '../src/main/memory.ts';

const PS = [
  '    1     0  9000 /sbin/launchd',
  '  500     1 120000 /Applications/binnacle.app/Contents/MacOS/binnacle',
  '  610   500 204800 /Users/owner/.local/bin/claude',
  '  611   610 10240 /bin/zsh',
  '  612   611  2048 /bin/sleep',
  '  700   500 51200 /Users/owner/.local/bin/claude',
  '  800     1 99999 /usr/bin/unrelated',
  'garbage line',
].join('\n');

test('ps rows parse pid, parent, resident kilobytes and the command', () => {
  assert.deepEqual(parsePsMemoryRows(PS)[2], { pid: 610, ppid: 500, rssKb: 204800, command: '/Users/owner/.local/bin/claude' });
  assert.equal(parsePsMemoryRows(PS).length, 7);
});

test('agent memory is each session root and its descendants, labelled by tab, and nothing else', () => {
  const agents = agentMemory(parsePsMemoryRows(PS), [
    { label: 'Agent terminal 1', pid: 610 },
    { label: 'Agent terminal 2', pid: 700 },
  ]);
  assert.deepEqual(agents, {
    kind: 'read',
    mb: 262,
    processes: [
      { pid: 610, label: 'Agent terminal 1 · claude', mb: 200 },
      { pid: 611, label: 'Agent terminal 1 · zsh', mb: 10 },
      { pid: 612, label: 'Agent terminal 1 · sleep', mb: 2 },
      { pid: 700, label: 'Agent terminal 2 · claude', mb: 50 },
    ],
  });
});

test('the total and the budget cover binnacle\'s Electron processes only; above 1.5 GB is over budget', () => {
  const agents = { kind: 'read' as const, mb: 4000, processes: [] };
  const under = memoryReport(
    [
      { pid: 500, type: 'Browser', workingSetKb: 300 * 1024 },
      { pid: 501, type: 'Tab', workingSetKb: 900 * 1024 },
      { pid: 502, type: 'Utility', name: 'Network Service', workingSetKb: 336 * 1024 },
    ],
    agents,
  );
  assert.equal(MEMORY_BUDGET_MB, 1536);
  assert.equal(under.totalMb, 1536);
  assert.equal(under.level, 'warning');
  assert.deepEqual(under.app.map((entry) => entry.label), ['main process', 'renderer', 'Utility · Network Service']);
  assert.equal(memoryReport([{ pid: 500, type: 'Browser', workingSetKb: 1537 * 1024 }], agents).level, 'over');
});

test('memory warns from 90% of the budget and is over above it, and the banner says which', () => {
  const agents = { kind: 'read' as const, mb: 0, processes: [] };
  const at = (mb: number) => memoryReport([{ pid: 500, type: 'Browser', workingSetKb: mb * 1024 }], agents);
  assert.equal(at(1382).level, 'normal');
  assert.equal(at(1383).level, 'warning');
  assert.equal(at(1536).level, 'warning');
  assert.equal(at(1537).level, 'over');
  assert.equal(memoryBannerText(at(1382)), null);
  assert.equal(memoryBannerText(at(1400)), 'Memory high: 1.37 GB of the 1.50 GB budget');
  assert.equal(memoryBannerText(at(1600)), 'Memory over budget: 1.56 GB of the 1.50 GB budget');
});

test('a process table with a parent cycle or a shared descendant counts each process once and ends', () => {
  const rows = [
    { pid: 610, ppid: 611, rssKb: 1024, command: '/bin/claude' },
    { pid: 611, ppid: 610, rssKb: 1024, command: '/bin/zsh' },
    { pid: 612, ppid: 612, rssKb: 1024, command: '/bin/self' },
  ];
  const agents = agentMemory(rows, [
    { label: 'Chat 1', pid: 610 },
    { label: 'Chat 2', pid: 611 },
    { label: 'Chat 3', pid: 612 },
  ]);
  assert.ok(agents.kind === 'read');
  assert.deepEqual(agents.processes.map((entry) => entry.pid).sort(), [610, 611, 612]);
  assert.equal(agents.mb, 3);
});

test('ps runs only while sessions exist, one read at a time, and a read that hangs is aborted at the timeout', async () => {
  let calls = 0;
  let release: (rows: PsMemoryRow[]) => void = () => {};
  const reader = new AgentMemoryReader(() => {
    calls++;
    return new Promise((resolve) => (release = resolve));
  }, 50);
  assert.deepEqual(await reader.read([]), { kind: 'read', mb: 0, processes: [] });
  assert.equal(calls, 0);

  const roots = [{ label: 'Chat 1', pid: 610 }];
  const first = reader.read(roots);
  const second = reader.read(roots);
  assert.equal(calls, 1);
  release([{ pid: 610, ppid: 1, rssKb: 2048, command: '/bin/claude' }]);
  assert.deepEqual(await first, await second);
  assert.equal((await first).kind, 'read');

  let aborted = false;
  const hanging = new AgentMemoryReader((signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
    aborted = true;
    reject(new Error('ps timed out'));
  })), 20);
  assert.deepEqual(await hanging.read(roots), { kind: 'unread', error: 'ps timed out' });
  assert.equal(aborted, true);
});
