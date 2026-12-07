import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { GATED_REPOS_FILE, keelLessDecision, normalizeRepoKey, parseGatedRegistry, readGatedRegistry } from '../src/main/gatedRegistry.ts';

const KEEL_HELPER_OUTCOMES_REPO_KEY: Array<[string, string | null]> = [
  ['git@github.com:Acme/App.git', 'acme/app'],
  ['https://github.com/acme/app', 'acme/app'],
  ['https://github.com/acme/app.git/', 'acme/app'],
  ['ssh://git@host:22/Owner/Repo.git', 'owner/repo'],
  ['/srv/git/team/repo.git', 'team/repo'],
  ['repo', null],
  ['', null],
  ['  https://x/y/z.git  ', 'y/z'],
  ['a:b', 'a/b'],
  ['file:///tmp/remotes/acme/app.git', 'acme/app'],
  ['////', null],
  ['C:\\x\\y', 'c/\\x\\y'],
  ['git@host:İ/ß.git', 'i̇/ß'],
];
const KEEL_HOOKKIT_ORIGIN_FORMS = ['git@example.com:Acme/App.git', 'https://example.com/acme/app', '/tmp/remotes/acme/app.git/'];
const KEEL_BLANK_SEMANTICS_EDGES = ['\u001c', '\u001f', '\u0085', '\ufeff', ' '];

const HEADER = 'origin\tgate\tintegration_base\trisk_rules\ttests';

test('the repo key matches keel normalizeRepoKey on every recorded outcome', () => {
  assert.equal(KEEL_HELPER_OUTCOMES_REPO_KEY.length, 13);
  for (const [origin, expected] of KEEL_HELPER_OUTCOMES_REPO_KEY) assert.equal(normalizeRepoKey(origin), expected, JSON.stringify(origin));
  for (const origin of KEEL_HOOKKIT_ORIGIN_FORMS) assert.equal(normalizeRepoKey(origin), 'acme/app', origin);
  assert.equal(normalizeRepoKey('app.git'), null);
  assert.equal(normalizeRepoKey(null), null);
  for (const edge of KEEL_BLANK_SEMANTICS_EDGES) {
    assert.equal(normalizeRepoKey('https://github.com/Acme/App.git' + edge), 'acme/app', JSON.stringify(edge));
    assert.equal(normalizeRepoKey(edge + 'https://github.com/Acme/App'), 'acme/app', JSON.stringify(edge));
  }
});

test('no data rows means no registry: an empty file, comments and blank lines, or a header alone', () => {
  for (const text of ['', '\n\n', '# gated repos\n\n', `${HEADER}\n`, `# note\n${HEADER}\n \t \n# acme/app\tcode\n`]) {
    assert.deepEqual(parseGatedRegistry(text), { kind: 'none' }, JSON.stringify(text));
  }
});

test('data rows are keyed by their first tab field, lowercased, past comments, blank lines and any line break', () => {
  const text = `# owner registry\r\n${HEADER}\r\n\r\nAcme/App\tcode\tmain\tacme\trequired\r# old/repo\tcode\nteam/tool\toff\n`;
  assert.deepEqual(parseGatedRegistry(text), { kind: 'rows', keys: ['acme/app', 'team/tool'] });
});

test('the gate column is never read, so an off row still counts', () => {
  assert.deepEqual(parseGatedRegistry(`${HEADER}\nacme/app\toff\tmain\tacme\tnone\n`), { kind: 'rows', keys: ['acme/app'] });
});

test('a first line that does not start with the origin header breaks the registry', () => {
  for (const text of ['acme/app\tcode\tmain\tacme\trequired\n', `\ufeff${HEADER}\nacme/app\tcode\n`, 'Origin\tgate\nacme/app\tcode\n', 'gate\torigin\nacme/app\tcode\n']) {
    assert.equal(parseGatedRegistry(text).kind, 'broken', JSON.stringify(text));
  }
});

test('a row with an empty or whitespace first field breaks the registry', () => {
  for (const row of ['\tcode\tmain\tacme\trequired', ' \tcode', '\ufeff\tcode']) {
    assert.equal(parseGatedRegistry(`${HEADER}\nacme/app\tcode\n${row}\n`).kind, 'broken', JSON.stringify(row));
  }
});

test('a missing file is no registry; a file that cannot be read is broken', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-registry-'));
  const locked = path.join(dir, 'locked', GATED_REPOS_FILE);
  t.after(() => {
    chmodSync(locked, 0o600);
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(readGatedRegistry(path.join(dir, GATED_REPOS_FILE)), { kind: 'none' });

  mkdirSync(path.join(dir, 'folder', GATED_REPOS_FILE), { recursive: true });
  assert.equal(readGatedRegistry(path.join(dir, 'folder', GATED_REPOS_FILE)).kind, 'broken');

  mkdirSync(path.dirname(locked));
  writeFileSync(locked, `${HEADER}\nacme/app\tcode\n`);
  chmodSync(locked, 0o000);
  assert.equal(readGatedRegistry(locked).kind, 'broken');

  const readable = path.join(dir, GATED_REPOS_FILE);
  writeFileSync(readable, `${HEADER}\nacme/app\tcode\n`);
  assert.deepEqual(readGatedRegistry(readable), { kind: 'rows', keys: ['acme/app'] });
});

test('the keel-less decision: no registry runs, a listed repo is refused, an unlisted one runs, a broken registry or unknown origin refuses', () => {
  const rows = { kind: 'rows', keys: ['acme/app'] } as const;
  assert.deepEqual(keelLessDecision({ kind: 'none' }, null), { run: true, registry: 'none' });
  assert.deepEqual(keelLessDecision(rows, 'team/tool'), { run: true, registry: 'rows' });
  assert.deepEqual(keelLessDecision(rows, 'acme/app'), { run: false, reason: 'listed', detail: 'acme/app' });
  assert.deepEqual(keelLessDecision(rows, null), { run: false, reason: 'origin_unknown', detail: 'the origin remote could not be read' });
  assert.deepEqual(keelLessDecision({ kind: 'broken', detail: 'no origin header' }, 'team/tool'), { run: false, reason: 'registry_broken', detail: 'no origin header' });
});

const KEEL_REGISTRY_MODULE = path.join(os.homedir(), 'git', 'keel', 'lib', 'evidence', 'registry.ts');
const EDGE_CHARACTERS = ['', ' ', '\t', '\n', '\r', '\u000b', '\u000c', '\u001c', '\u001f', '\u0085', '\u00a0', '\u1680', '\u2000', '\u2028', '\u3000', '\ufeff', '\u200b'];
const ORIGIN_PREFIXES = ['', 'https://github.com/', 'git@github.com:', 'ssh://git@host:22/', 'file:///tmp/', '/', 'host:', 'C:\\'];
const ORIGIN_PATHS = ['Acme/App', 'a/b/c', 'single', '', 'x/', 'org/repo.git', 'org/repo.git/', 'ORG/Repo.GIT', 'o/r.git.git', 'o//r', 'o/r//', '.git', 'o/.git', 'a:b:c'];
const RANDOM_ALPHABET = ['a', 'B', '/', ':', '.', 'g', 'i', 't', ' ', '\t', '\u0085', '\u00a0', '\ufeff', '\u001f', '-', '_', '\\'];

function generatedOrigins(): Array<string | null | undefined> {
  const origins: Array<string | null | undefined> = [null, undefined, ''];
  for (const prefix of ORIGIN_PREFIXES)
    for (const repoPath of ORIGIN_PATHS)
      for (const edge of EDGE_CHARACTERS) {
        origins.push(`${prefix}${repoPath}${edge}`, `${edge}${prefix}${repoPath}`, `${edge}${prefix}${repoPath}${edge}`);
      }
  let seed = 20261207;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (let n = 0; n < 5000; n++) {
    const length = next() % 14;
    origins.push(Array.from({ length }, () => RANDOM_ALPHABET[next() % RANDOM_ALPHABET.length]).join(''));
  }
  return origins;
}

test(
  "normalizeRepoKey agrees with keel's own normalizeRepoKey on generated origins (imported in this test only, from the local keel checkout)",
  { skip: existsSync(KEEL_REGISTRY_MODULE) ? false : `${KEEL_REGISTRY_MODULE} is absent` },
  async () => {
    const keel = (await import(pathToFileURL(KEEL_REGISTRY_MODULE).href)) as { normalizeRepoKey: (origin: string | null | undefined) => string | null };
    const origins = generatedOrigins();
    assert.ok(origins.length > 5000);
    const disagreements = origins.filter((origin) => normalizeRepoKey(origin) !== keel.normalizeRepoKey(origin));
    assert.deepEqual(disagreements.slice(0, 10).map((origin) => JSON.stringify(origin)), []);
  },
);
