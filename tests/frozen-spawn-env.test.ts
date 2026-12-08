import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { execKeel } from '../src/main/gateCheck.ts';
import { GIT_BINARY, runGit } from '../src/main/git.ts';
import { execSetupCommand } from '../src/main/keelSetup.ts';
import { execShellRunner } from '../src/main/loginShell.ts';
import { buildSpawnEnv, type SpawnEnv } from '../src/main/spawnEnv.ts';

const COVERAGE_DIR_NAME = 'NODE_V8_COVERAGE';

function frozenEnvWhileCoverageIsOn(t: TestContext): { env: SpawnEnv; home: string } {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'binnacle-frozen-env-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  if (process.env[COVERAGE_DIR_NAME] === undefined) {
    process.env[COVERAGE_DIR_NAME] = path.join(home, 'coverage');
    t.after(() => delete process.env[COVERAGE_DIR_NAME]);
  }
  const env = buildSpawnEnv({ home, user: 'owner', shell: '/bin/sh', tmpdir: home }, {}, ['/usr/bin', '/bin']);
  assert.ok(Object.isFrozen(env));
  return { env, home };
}

test('a setup command runs with the frozen spawn env while node collects coverage', async (t) => {
  const { env } = frozenEnvWhileCoverageIsOn(t);
  assert.deepEqual(await execSetupCommand('/bin/echo', ['ran'], env), { exitCode: 0, stdout: 'ran\n' });
});

test('a keel call runs with the frozen spawn env while node collects coverage', async (t) => {
  const { env } = frozenEnvWhileCoverageIsOn(t);
  assert.deepEqual(await execKeel('/bin/echo', ['ran'], env), { exitCode: 0, stdout: 'ran\n', stderr: '' });
});

test('a git command runs with the frozen spawn env while node collects coverage', async (t) => {
  const { env, home } = frozenEnvWhileCoverageIsOn(t);
  execFileSync(GIT_BINARY, ['init', '--quiet', home]);
  assert.deepEqual(await runGit('showToplevel', home, env), { ok: true, stdout: `${home}\n` });
});

test('the login shell runs with the frozen spawn env while node collects coverage', async (t) => {
  const { env } = frozenEnvWhileCoverageIsOn(t);
  assert.equal(await execShellRunner(env)('/bin/sh', ['-c', 'echo ran'], 5000), 'ran\n');
});
