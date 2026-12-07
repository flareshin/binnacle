import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryBannerText } from '../src/renderer/state/memory.ts';
import { agentMemory, MEMORY_BUDGET_MB, memoryReport, parsePsMemoryRows } from '../src/main/memory.ts';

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
