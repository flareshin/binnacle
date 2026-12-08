import assert from 'node:assert/strict';
import test from 'node:test';
import { isBranchName, isRefName } from '../src/shared/refName.ts';

test('a branch name takes letters, digits, dot, underscore, dash and slash, and nothing git would read as an option, a path trick or a full ref', () => {
  for (const name of ['fix-login', 'feat/login_v2', 'release-1.2', 'a']) assert.equal(isBranchName(name), true, name);
  for (const name of ['', 'Fix Login Bug!', '--force', '-x', '/lead', 'trail/', 'a..b', 'a//b', 'x.lock', 'end.', '.hidden', 'a/.b', 'a/-b', 'refs/heads/x', 'a'.repeat(201)]) {
    assert.equal(isBranchName(name), false, name);
  }
});

test('a base ref may be a full ref name, which a new branch may not', () => {
  assert.equal(isRefName('refs/remotes/origin/main'), true);
  assert.equal(isBranchName('refs/remotes/origin/main'), false);
});
