import assert from 'node:assert/strict';
import test from 'node:test';
import type { CodexGuard, GuardReading } from '../src/main/codex/codexGuard.ts';
import { codexWrites, DEV_BUILD_TEXT, gatedWithoutHookText, gateUnreadText, NO_KEEL_TEXT, noHookText, noWrites, type CodexWritesDeps } from '../src/main/codex/codexWrites.ts';
import type { GateDetection } from '../src/main/gateCheck.ts';
import type { GatedRegistry } from '../src/main/gatedRegistry.ts';

const GUARD: CodexGuard = { hooksFile: '/h/.codex/hooks.json', hooksText: '{}', scripts: [] };
const READY: GuardReading = { ok: true, guard: GUARD };
const MISSING: GuardReading = { ok: false, detail: 'not installed' };
const unused = (): never => assert.fail('this check should not run');
const withKeel = (gate: GateDetection, readGuard: () => Promise<GuardReading>, isPackaged = true): CodexWritesDeps => ({ isPackaged, keelAbsence: async () => null, detectGate: async () => gate, readGuard, readRegistry: unused, originKey: unused });
const withoutKeel = (registry: GatedRegistry, originKey: string | null = 'owner/app'): CodexWritesDeps => ({
  isPackaged: true,
  keelAbsence: async () => ({ cause: 'not_installed', detail: 'x' }),
  detectGate: unused,
  readGuard: unused,
  readRegistry: () => registry,
  originKey: async () => originKey,
});

test("with keel and its Codex hook, commands and edits are offered in a repository keel gates and in one it does not", async () => {
  for (const kind of ['gated', 'ungated'] as const) assert.deepEqual(await codexWrites(withKeel({ kind }, async () => READY), '/w'), { editsRefused: null, commandsRefused: null, guard: GUARD });
});

test("without keel's Codex hook, commands are refused everywhere, and edits too in a repository keel gates", async () => {
  assert.deepEqual(await codexWrites(withKeel({ kind: 'ungated' }, async () => MISSING), '/w'), { editsRefused: null, commandsRefused: noHookText('not installed'), guard: null });
  assert.deepEqual(await codexWrites(withKeel({ kind: 'gated' }, async () => MISSING), '/w'), noWrites(gatedWithoutHookText('not installed')));
});

test('nothing is offered when the gate cannot be read, or in a gated repository of a development build', async () => {
  assert.deepEqual(await codexWrites(withKeel({ kind: 'unknown', detail: 'keel not found' }, unused), '/w'), noWrites(gateUnreadText('keel not found')));
  assert.deepEqual(await codexWrites(withKeel({ kind: 'gated' }, unused, false), '/w'), noWrites(DEV_BUILD_TEXT));
  assert.equal((await codexWrites(withKeel({ kind: 'ungated' }, async () => READY, false), '/w')).commandsRefused, null);
});

test('without keel, commands are refused, and edits are offered only when the registry can be read and does not list the repository', async () => {
  const rows: GatedRegistry = { kind: 'rows', keys: ['owner/gated'] };
  const editsOnly = { editsRefused: null, commandsRefused: NO_KEEL_TEXT, guard: null };
  assert.deepEqual(await codexWrites(withoutKeel({ kind: 'none' }), '/w'), editsOnly);
  assert.deepEqual(await codexWrites(withoutKeel(rows), '/w'), editsOnly);
  const refusals: [CodexWritesDeps, RegExp][] = [
    [withoutKeel(rows, 'owner/gated'), /keel gates this repository/],
    [withoutKeel(rows, null), /could not read whether keel gates/],
    [withoutKeel({ kind: 'broken', detail: 'bad header' }), /bad header/],
  ];
  for (const [deps, why] of refusals) {
    const writes = await codexWrites(deps, '/w');
    assert.match(writes.editsRefused ?? '', why);
    assert.deepEqual(writes, noWrites(writes.editsRefused!));
  }
});
