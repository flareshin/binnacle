import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MAX_REGISTRY_COLUMNS, MAX_REGISTRY_ROWS, MAX_REGISTRY_VALUE_CHARS, registryChangeText, registryRowChanges, storedRegistryRows, type RegistryRows } from '../src/shared/registryRows.ts';
import { readFileSync } from 'node:fs';
import { parseGatedRegistry } from '../src/main/gatedRegistry.ts';
import { parseRegistryRows, readRegistryRows, RegistryWatch } from '../src/main/registryWatch.ts';

const HEADER = 'origin\tgate\tintegration_base\tauto_merge';
const SEEN_AT = '2026-12-14T10:42:00.000Z';

function rows(...lines: string[]): RegistryRows {
  return parseRegistryRows([HEADER, ...lines].join('\n'))!;
}

test('registry rows are read by lowercased origin with the header naming each value, skipping blank and comment lines', () => {
  const text = ['# keel registry', '', HEADER, 'Acme/Web-App\tcode\tmain\tfalse', '   ', 'acme/tools\toff\tdevelop'].join('\r\n');
  assert.deepEqual(parseRegistryRows(text), {
    'acme/web-app': { gate: 'code', integration_base: 'main', auto_merge: 'false' },
    'acme/tools': { gate: 'off', integration_base: 'develop' },
  });
  assert.deepEqual(parseRegistryRows(''), {});
  assert.deepEqual(parseRegistryRows(HEADER), {});
  assert.equal(parseRegistryRows('repo\tgate\nacme/web-app\tcode'), null);
  assert.equal(parseRegistryRows(HEADER + '\n\tcode\tmain\tfalse'), null);
});

test('a missing registry file reads as no rows and an unreadable one as not read', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-registry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(readRegistryRows(path.join(dir, 'gated-repos.tsv')), {});
  assert.equal(readRegistryRows(dir), null);
  writeFileSync(path.join(dir, 'gated-repos.tsv'), HEADER + '\nacme/web-app\tcode\tmain\tfalse\n');
  assert.deepEqual(readRegistryRows(path.join(dir, 'gated-repos.tsv')), { 'acme/web-app': { gate: 'code', integration_base: 'main', auto_merge: 'false' } });
});

test('a changed value, a removed row and an added row are each reported with the earlier and the current values', () => {
  const before = rows('acme/web-app\tcode\tmain\tfalse', 'acme/tools\tcode\tdevelop\tfalse', 'acme/same\tcode\tmain\tfalse');
  const after = rows('acme/web-app\toff\tmain\ttrue', 'acme/same\tcode\tmain\tfalse', 'acme/new\tcode\tmain\ttrue');
  assert.deepEqual(registryRowChanges(before, after, SEEN_AT), [
    { origin: 'acme/web-app', seenAt: SEEN_AT, kind: 'changed', fields: [{ name: 'gate', previous: 'code', current: 'off' }, { name: 'auto_merge', previous: 'false', current: 'true' }] },
    { origin: 'acme/tools', seenAt: SEEN_AT, kind: 'removed', fields: [{ name: 'gate', previous: 'code', current: null }, { name: 'integration_base', previous: 'develop', current: null }, { name: 'auto_merge', previous: 'false', current: null }] },
    { origin: 'acme/new', seenAt: SEEN_AT, kind: 'added', fields: [{ name: 'gate', previous: null, current: 'code' }, { name: 'integration_base', previous: null, current: 'main' }, { name: 'auto_merge', previous: null, current: 'true' }] },
  ]);
  assert.deepEqual(registryRowChanges(before, before, SEEN_AT), []);
});

test('the change line names each value with its earlier and current text', () => {
  const [changed, removed, added] = registryRowChanges(rows('acme/web-app\tcode\tmain\tfalse', 'acme/tools\tcode\tdevelop'), rows('acme/web-app\toff\tmain', 'acme/new\tcode'), SEEN_AT);
  assert.equal(registryChangeText(changed!), 'gate code → off · auto_merge false → not set');
  assert.equal(registryChangeText(removed!), 'row removed (was gate code · integration_base develop)');
  assert.equal(registryChangeText(added!), 'row added (gate code)');
});

interface WatchHarness {
  watch: RegistryWatch;
  file: { rows: RegistryRows | null };
  remembered: RegistryRows[];
  clock: { now: string };
  logged: string[];
}

function watchWith(lastSeen: RegistryRows | null, current: RegistryRows | null, rememberFails = false): WatchHarness {
  const file = { rows: current };
  const remembered: RegistryRows[] = [];
  const clock = { now: SEEN_AT };
  const logged: string[] = [];
  const watch = new RegistryWatch({
    read: () => file.rows,
    lastSeen,
    remember: (seen) => {
      if (rememberFails) throw new Error('EACCES: state.json');
      remembered.push(seen);
    },
    now: () => new Date(clock.now),
    log: (event) => logged.push(event),
  });
  return { watch, file, remembered, clock, logged };
}

test('a row that differs from the one an earlier run saw is listed for its repo and the new rows are remembered', () => {
  const { watch, remembered } = watchWith(rows('acme/web-app\tcode\tmain\tfalse', 'acme/tools\tcode\tmain\tfalse'), rows('acme/web-app\toff\tmain\tfalse', 'acme/tools\tcode\tmain\tfalse'));
  watch.see();
  assert.deepEqual(watch.changesFor('acme/web-app'), [{ origin: 'acme/web-app', seenAt: SEEN_AT, kind: 'changed', fields: [{ name: 'gate', previous: 'code', current: 'off' }] }]);
  assert.deepEqual(watch.changesFor('acme/tools'), []);
  assert.deepEqual(remembered, [rows('acme/web-app\toff\tmain\tfalse', 'acme/tools\tcode\tmain\tfalse')]);
});

test('with no rows from an earlier run nothing is listed and the rows are remembered once', () => {
  const { watch, file, remembered, logged } = watchWith(null, rows('acme/web-app\tcode\tmain\tfalse'));
  watch.see();
  watch.see();
  assert.deepEqual(watch.changesFor('acme/web-app'), []);
  assert.equal(remembered.length, 1);
  assert.deepEqual(logged, []);
  file.rows = rows('acme/web-app\toff\tmain\tfalse');
  watch.see();
  assert.deepEqual(logged, ['registry.changed']);
});

test('a change during the run is listed, stays listed after the row is changed back, and a removed row is listed', () => {
  const start = rows('acme/web-app\tcode\tmain\tfalse');
  const { watch, file, remembered, clock } = watchWith(start, start);
  watch.see();
  assert.deepEqual(watch.changesFor('acme/web-app'), []);
  assert.deepEqual(remembered, []);

  file.rows = rows('acme/web-app\toff\tmain\tfalse');
  clock.now = '2026-12-14T10:50:00.000Z';
  watch.see();
  file.rows = start;
  clock.now = '2026-12-14T10:51:00.000Z';
  watch.see();
  file.rows = {};
  clock.now = '2026-12-14T10:52:00.000Z';
  watch.see();
  assert.deepEqual(
    watch.changesFor('acme/web-app').map((change) => [change.seenAt, registryChangeText(change)]),
    [
      ['2026-12-14T10:50:00.000Z', 'gate code → off'],
      ['2026-12-14T10:51:00.000Z', 'gate off → code'],
      ['2026-12-14T10:52:00.000Z', 'row removed (was gate code · integration_base main · auto_merge false)'],
    ],
  );
  assert.equal(remembered.length, 3);
});

test('a registry that cannot be read lists nothing and leaves the remembered rows alone', () => {
  const { watch, file, remembered } = watchWith(rows('acme/web-app\tcode\tmain\tfalse'), null);
  watch.see();
  assert.deepEqual(watch.changesFor('acme/web-app'), []);
  assert.deepEqual(remembered, []);
  file.rows = rows('acme/web-app\toff\tmain\tfalse');
  watch.see();
  assert.equal(watch.changesFor('acme/web-app').length, 1);
});

test('stored rows are read defensively and bounded', () => {
  assert.deepEqual(storedRegistryRows({ 'acme/web-app': { gate: 'code', auto_merge: 7, nested: { a: 1 } }, 'acme/bad': 'code', 'acme/list': ['code'] }), { 'acme/web-app': { gate: 'code' } });
  assert.equal(storedRegistryRows(null), null);
  assert.equal(storedRegistryRows(['acme/web-app']), null);
  assert.equal(storedRegistryRows('rows'), null);
  const many = Object.fromEntries(Array.from({ length: MAX_REGISTRY_ROWS + 4 }, (_, index) => [`acme/repo-${index}`, { gate: 'code' }]));
  assert.equal(Object.keys(storedRegistryRows(many)!).length, MAX_REGISTRY_ROWS);
  const long = storedRegistryRows({ 'acme/web-app': { gate: 'x'.repeat(MAX_REGISTRY_VALUE_CHARS + 9) } })!;
  assert.equal(long['acme/web-app']!.gate!.length, MAX_REGISTRY_VALUE_CHARS);
});

test('the row reader and the refusal reader agree on which origins a registry lists', () => {
  const text = ['# keel registry', '', HEADER, 'Acme/Web-App\tcode\tmain\tfalse', ' \t ', 'acme/tools\toff\tdevelop'].join('\n');
  const refusal = parseGatedRegistry(text);
  assert.equal(refusal.kind, 'rows');
  assert.deepEqual(Object.keys(parseRegistryRows(text)!), refusal.kind === 'rows' ? [...refusal.keys] : []);
});

test('main starts the gate provider with a registry watch over the registry file, its remembered rows and the origin of each project root', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.ok(main.includes('    registry: new RegistryWatch({\n      read: () => readRegistryRows(registryFile),\n      lastSeen: appState.state().lastSeenRegistryRows,\n      remember: (rows) => appState.rememberRegistryRows(rows),'));
  assert.ok(main.includes('    originKey: (projectRoot) => readOriginKey(git, projectRoot),'));
  assert.ok(main.includes('    readRegistry: () => readGatedRegistry(registryFile),'));
});

test('a value with no header name is named by its column, and a row keeps at most the first columns', () => {
  assert.deepEqual(parseRegistryRows('origin\tgate\nacme/web-app\tcode\tmain\ttrue'), { 'acme/web-app': { gate: 'code', 'column 3': 'main', 'column 4': 'true' } });
  const wide = parseRegistryRows('origin\nacme/web-app\t' + Array.from({ length: MAX_REGISTRY_COLUMNS + 5 }, (_, index) => `v${index}`).join('\t'))!;
  assert.deepEqual(Object.keys(wide['acme/web-app']!), Array.from({ length: MAX_REGISTRY_COLUMNS }, (_, index) => `column ${index + 2}`));
});

test('the changes listed for a run are bounded, keeping the latest in the order seen', () => {
  const { watch, file, clock } = watchWith(rows('acme/web-app\tcode\tmain\t0'), rows('acme/web-app\tcode\tmain\t0'));
  for (let step = 1; step <= 104; step++) {
    file.rows = rows(`acme/web-app\tcode\tmain\t${step}`);
    clock.now = new Date(Date.parse(SEEN_AT) + step * 1000).toISOString();
    watch.see();
  }
  const listed = watch.changesFor('acme/web-app');
  assert.equal(listed.length, 100);
  assert.equal(registryChangeText(listed[0]!), 'auto_merge 4 → 5');
  assert.equal(registryChangeText(listed.at(-1)!), 'auto_merge 103 → 104');
});

test('a change is listed and logged even when remembering the rows fails, once, and the failure is logged', () => {
  const { watch, logged } = watchWith(rows('acme/web-app\tcode\tmain\tfalse'), rows('acme/web-app\toff\tmain\tfalse'), true);
  watch.see();
  watch.see();
  assert.deepEqual(watch.changesFor('acme/web-app').map(registryChangeText), ['gate code → off']);
  assert.deepEqual(logged, ['registry.changed', 'registry.not_remembered']);
});
