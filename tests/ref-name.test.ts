import assert from 'node:assert/strict';
import test from 'node:test';
import { BRANCH_NAME_RULE, isBaseRefName, isBranchName, isPublishableBranchName, isRefName } from '../src/shared/refName.ts';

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

test('a name of exactly 200 characters is the longest one taken', () => {
  assert.equal(isBranchName('a'.repeat(200)), true);
  assert.equal(isBranchName('a'.repeat(201)), false);
});

test('the rule shown to the user names the length limit, the part rule and the endings and prefixes that are refused', () => {
  assert.match(BRANCH_NAME_RULE, /no spaces, 200 characters at most/);
  assert.match(BRANCH_NAME_RULE, /No part between slashes may be empty or start with "\." or "-"/);
  assert.match(BRANCH_NAME_RULE, /cannot end with "\." or "\.lock", contain "\.\." or start with "refs\/"/);
});

test('every character the rule names is taken inside a name, and a character it does not name is refused', () => {
  const named = [...BRANCH_NAME_RULE.split(', with no spaces')[0]!.matchAll(/"(.)"/g)].map((match) => match[1]!);
  assert.deepEqual(named, ['.', '_', '-', '/']);
  for (const character of named) assert.equal(isBranchName(`a${character}b`), true, character);
  for (const character of ['+', ' ', '~', '^', ':', '?', '*', '[', '\\', '@']) assert.equal(isBranchName(`a${character}b`), false, character);
});

test('a base ref takes letters, marks and digits of any script, and keeps every structural refusal of a ref name', () => {
  for (const name of ['기능/테스트', 'feat/x', 'feature/日本語-1', 'refs/heads/기능/테스트', 'origin/ünïcode', 'a'.repeat(200)]) assert.equal(isBaseRefName(name), true, name);
  for (const name of ['', '-x', '--upload-pack=x', 'a..b', 'a b', 'a~1', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', 'x.lock', 'end.', '/a', 'a/', 'a//b', '.hidden', 'a/.b', 'a/-b', 'a\u0000b', 'a\nb', 'a\u202eb', 'a@b', 'a'.repeat(201)]) {
    assert.equal(isBaseRefName(name), false, JSON.stringify(name));
  }
});

test('a branch that exists may be published under a name of any script and with # @ +, but not under a full ref name or one that hides a character or breaks the ref structure', () => {
  for (const name of ['기능/로그인', 'fix/#123', 'user@fix', 'feat+x', 'feat/login', 'a'.repeat(200)]) assert.equal(isPublishableBranchName(name), true, name);
  for (const name of ['', 'refs/heads/x', '--force', 'a/-b', 'a:b', 'a b', 'a@{1}', 'a..b', 'a.lock', 'a\u{202e}b', 'a\u{200b}b', 'a\u{3164}b', 'a\nb', 'a'.repeat(201)]) assert.equal(isPublishableBranchName(name), false, JSON.stringify(name));
});

test('a new branch name stays ASCII even though a base ref is not', () => {
  assert.equal(isBranchName('기능/테스트'), false);
  assert.equal(isRefName('기능/테스트'), false);
  assert.equal(isBaseRefName('기능/테스트'), true);
});
