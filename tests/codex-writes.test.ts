import assert from 'node:assert/strict';
import test from 'node:test';
import { codexWritesRefusal, GATED_REPO_TEXT, gateUnreadText, type CodexWritesDeps } from '../src/main/codex/codexWrites.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import type { GatedRegistry } from '../src/main/gatedRegistry.ts';

const unused = (): never => assert.fail('this check should not run');
const withKeel = (gate: GateDetection): CodexWritesDeps => ({ keelAbsence: async () => null, detectGate: async () => gate, readRegistry: unused, originKey: unused });
const withoutKeel = (registry: GatedRegistry, originKey: string | null = 'owner/app'): CodexWritesDeps => ({ keelAbsence: async () => ({ cause: 'not_installed', detail: 'x' }), detectGate: unused, readRegistry: () => registry, originKey: async () => originKey });

test('with keel, edits are offered only in a repository keel says it does not gate', async () => {
  assert.equal(await codexWritesRefusal(withKeel({ kind: 'ungated' }), '/w'), null);
  assert.equal(await codexWritesRefusal(withKeel({ kind: 'gated' }), '/w'), GATED_REPO_TEXT);
  assert.equal(await codexWritesRefusal(withKeel({ kind: 'unknown', detail: 'keel not found' }), '/w'), gateUnreadText('keel not found'));
});

test('without keel, edits are offered only when the registry can be read and does not list the repository', async () => {
  const rows: GatedRegistry = { kind: 'rows', keys: ['owner/gated'] };
  assert.equal(await codexWritesRefusal(withoutKeel({ kind: 'none' }), '/w'), null);
  assert.equal(await codexWritesRefusal(withoutKeel(rows), '/w'), null);
  assert.equal(await codexWritesRefusal(withoutKeel(rows, 'owner/gated'), '/w'), GATED_REPO_TEXT);
  assert.match((await codexWritesRefusal(withoutKeel(rows, null), '/w')) ?? '', /could not read whether keel gates/);
  assert.match((await codexWritesRefusal(withoutKeel({ kind: 'broken', detail: 'bad header' }), '/w')) ?? '', /bad header/);
});
