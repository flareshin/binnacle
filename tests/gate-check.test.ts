import assert from 'node:assert/strict';
import test from 'node:test';
import { detectGate, parseKeelCheck, type KeelRunner } from '../src/main/gateCheck.ts';
import { keelCheckArgs } from '../src/main/keelArgs.ts';

const UNGATED_OBSERVED =
  '{"gated":false,"head":"d3b7ad7cf12c9a3badc37c69a2ce4ad49e70b9c7","ok":true,"reasons":[],"repo":null,"risk":null,"root_run_id":null}\n';
const GATED_NOT_READY =
  '{"gated":true,"head":"aaaa","ok":false,"reasons":[{"rule_id":"K2","text":"tests missing"}],"repo":"o/r","risk":"standard","root_run_id":null}\n';

test('check runs as keel evidence check --repo <worktree>', () => {
  assert.deepEqual(keelCheckArgs('/repos/wt'), ['evidence', 'check', '--repo', '/repos/wt']);
});

test('the observed ungated output is ungated', () => {
  assert.deepEqual(parseKeelCheck({ exitCode: 0, stdout: UNGATED_OBSERVED, stderr: '' }), { kind: 'ungated' });
});

test('exit 1 with gated true is gated', () => {
  assert.deepEqual(parseKeelCheck({ exitCode: 1, stdout: GATED_NOT_READY, stderr: '' }), { kind: 'gated' });
  assert.deepEqual(parseKeelCheck({ exitCode: 0, stdout: GATED_NOT_READY.replace('"ok":false', '"ok":true'), stderr: '' }), { kind: 'gated' });
});

test('any other exit, unparseable output or a contradiction is unknown', () => {
  const usage = parseKeelCheck({ exitCode: 2, stdout: '', stderr: 'keel: /x is not in a git repository\nusage:\n' });
  assert.deepEqual(usage, { kind: 'unknown', detail: 'exit 2: keel: /x is not in a git repository' });
  assert.equal(parseKeelCheck({ exitCode: 127, stdout: '', stderr: 'exec: node: not found' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: 0, stdout: 'ready', stderr: '' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: 0, stdout: '[]', stderr: '' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: 0, stdout: '{"ok":true}', stderr: '' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: 0, stdout: '{"gated":"no","ok":true}', stderr: '' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: 1, stdout: UNGATED_OBSERVED, stderr: '' }).kind, 'unknown');
  assert.equal(parseKeelCheck({ exitCode: null, stdout: '', stderr: '', failure: 'keel check timed out' }).kind, 'unknown');
});

test('a missing keel is unknown without running anything', async () => {
  let ran = false;
  const run: KeelRunner = async () => {
    ran = true;
    return { exitCode: 0, stdout: UNGATED_OBSERVED, stderr: '' };
  };
  assert.deepEqual(await detectGate(run, null, '/repos/wt', {}), { kind: 'unknown', detail: 'keel not found' });
  assert.equal(ran, false);
  assert.deepEqual(await detectGate(run, '/k/keel', '/repos/wt', {}), { kind: 'ungated' });
});
