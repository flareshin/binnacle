import assert from 'node:assert/strict';
import test from 'node:test';
import { hideSecrets } from '../src/main/ownerConfirm.ts';
import { chatHarness, flush, SESSION_ID } from './helpers/fakeChat.ts';
import { fakeAnthropicKey, fakeJwt, fakeKey, urlWithPassword } from './helpers/fakeSecrets.ts';

const TOKEN = fakeAnthropicKey('api03', 'planted', 'Tok3nValue');
const PASSWORD = fakeKey('hunter', 'planted', 'pw');

test('the redaction helper replaces every credential shape with [hidden] and leaves the rest of the text', () => {
  assert.equal(hideSecrets(`key ${TOKEN} end`), 'key [hidden] end');
  assert.equal(hideSecrets(`curl -H 'Authorization: Bearer ${fakeKey('abc', 'def123')}' x`), "curl -H 'Authorization: Bearer [hidden]' x");
  assert.equal(hideSecrets(`git clone ${urlWithPassword('https', 'owner', PASSWORD, 'example.com/r.git')}`), 'git clone https://owner:[hidden]@example.com/r.git');
  assert.equal(hideSecrets(`jwt ${fakeJwt()}`), 'jwt [hidden]');
  assert.equal(hideSecrets(fakeKey('xoxb', '123', 'abc')), '[hidden]');
  assert.equal(hideSecrets('npm test --watch'), 'npm test --watch');
});

async function sessionAllowed(chat: ReturnType<typeof chatHarness>, tool: string, input: Record<string, unknown>) {
  const asked = chat.query.ask(tool, input);
  await flush();
  const card = [...chat.items].reverse().find((item) => item.kind === 'permission');
  assert.ok(card?.kind === 'permission');
  assert.equal(card.target, input.command);
  assert.equal(chat.session.answerPermission(card.id, 'allow_session'), true);
  assert.deepEqual(await asked.result, { behavior: 'allow' });
  assert.deepEqual(await chat.query.ask(tool, input).result, { behavior: 'allow' });
}

test('a planted token in a tool target, in claude\'s stderr and in the failure message never reaches any logged field; the card and the error state still show what they showed', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  const command = `curl -H "x-api-key: ${TOKEN}" ${urlWithPassword('https', 'owner', PASSWORD, 'api.example.com/v1')}`;
  await sessionAllowed(chat, 'Bash', { command, description: 'Call the API' });

  chat.children[0]!.stderr.write(`error: request with ${TOKEN} was rejected by https://owner:${PASSWORD}@api.example.com\nsecond line ${TOKEN}\n`);
  await flush();
  chat.children[0]!.emit('exit', 1, null);
  chat.query.fail(new Error(`Claude Code process exited with code 1: ${TOKEN}`));
  await flush();
  await flush();

  const logged = JSON.stringify(chat.logs);
  for (const planted of [TOKEN, PASSWORD, 'Tok3nValue', 'api.example.com/v1']) assert.ok(!logged.includes(planted), planted);

  const allowed = chat.logs.find(([event]) => event === 'chat.permission_session_allowed');
  assert.deepEqual(allowed?.[1], { sessionId: SESSION_ID, tool: 'Bash', targetKind: 'text', targetLength: command.length });
  const stderrLength = `error: request with ${TOKEN} was rejected by https://owner:${PASSWORD}@api.example.com\nsecond line ${TOKEN}\n`.length;
  const firstLine = 'error: request with [hidden] was rejected by https://owner:[hidden]@api.example.com';
  const exited = chat.logs.find(([event]) => event === 'chat.process_exited')?.[1];
  assert.deepEqual({ length: exited?.stderrLength, line: exited?.stderrFirstLine, tail: 'stderrTail' in (exited ?? {}) }, { length: stderrLength, line: firstLine, tail: false });
  const failed = chat.logs.find(([event]) => event === 'chat.failed')?.[1];
  assert.equal(failed?.message, 'Claude Code process exited with code 1: [hidden]');
  assert.deepEqual(chat.states.at(-1), { phase: 'error', message: `Claude Code process exited with code 1: ${TOKEN}` });
  assert.deepEqual({ length: failed?.stderrLength, line: failed?.stderrFirstLine, tail: 'stderrTail' in (failed ?? {}) }, { length: stderrLength, line: firstLine, tail: false });
});

test('the logged stderr line is redacted before it is cut at 120 characters, so a token across the cut leaves no prefix', async () => {
  const chat = chatHarness();
  chat.children[0]!.stderr.write(`${'x'.repeat(117)} ${TOKEN}\n`);
  await flush();
  chat.children[0]!.emit('exit', 1, null);
  const exited = chat.logs.find(([event]) => event === 'chat.process_exited')?.[1];
  assert.equal(exited?.stderrFirstLine, `${'x'.repeat(117)} [h`);
  assert.equal(String(exited?.stderrFirstLine).length, 120);
});

test('when stderr outgrew the kept tail, the cut first line is skipped and the next whole line is logged', async () => {
  const chat = chatHarness();
  const cutRun = `${'q'.repeat(5000)}sk-ant-`;
  chat.children[0]!.stderr.write(`${cutRun}${'r'.repeat(10)}\nwhole line\n`);
  await flush();
  chat.children[0]!.emit('exit', 1, null);
  const exited = chat.logs.find(([event]) => event === 'chat.process_exited')?.[1];
  assert.deepEqual({ length: exited?.stderrLength, line: exited?.stderrFirstLine }, { length: cutRun.length + 10 + 1 + 'whole line\n'.length, line: 'whole line' });
});

test('a target is logged by its kind and length: a URL, a path or other text', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  const kinds: Array<[Record<string, unknown>, string]> = [
    [{ command: 'https://example.com/a' }, 'url'],
    [{ command: '/Users/owner/x' }, 'path'],
    [{ command: '~/x' }, 'path'],
    [{ command: './x' }, 'path'],
    [{ command: 'ls -la' }, 'text'],
  ];
  for (const [input] of kinds) await sessionAllowed(chat, 'Bash', input);
  const logged = chat.logs.filter(([event]) => event === 'chat.permission_session_allowed').map(([, fields]) => [fields.targetKind, fields.targetLength]);
  assert.deepEqual(logged, kinds.map(([input, kind]) => [kind, String(input.command).length]));
});

const STDERR_TEXT = `Error: Bash ran cat ~/notes/plan.md and printed: quarterly plan for the board ${TOKEN}`;
const SDK_EXIT = 'Claude Code process exited with code 1';
const sdkExitError = () => new Error(`${SDK_EXIT}. stderr: ${STDERR_TEXT}\nsecond stderr line with file text`);

function assertNoStderrLogged(logs: ReadonlyArray<[string, Record<string, unknown>]>): void {
  const logged = JSON.stringify(logs);
  for (const planted of ['. stderr: ', 'cat ~/notes', 'plan.md', 'quarterly plan', 'file text', 'Tok3nValue']) assert.ok(!logged.includes(planted), planted);
}

test('a failure in the SDK\'s real shape, exit code then ". stderr: " and the tail, logs only the part before the stderr; the error state still shows the whole message', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  chat.children[0]!.emit('exit', 1, null);
  chat.query.fail(sdkExitError());
  await flush();
  await flush();

  const failed = chat.logs.find(([event]) => event === 'chat.failed')?.[1];
  assert.equal(failed?.message, SDK_EXIT);
  assertNoStderrLogged(chat.logs);
  assert.deepEqual(chat.states.at(-1), { phase: 'error', message: sdkExitError().message });
});

test('a logged failure message with no stderr part is redacted and then cut at 120 characters', async () => {
  const chat = chatHarness();
  chat.session.send('go');
  chat.query.fail(new Error(`${'m'.repeat(118)} ${TOKEN} after`));
  await flush();
  await flush();
  assert.equal(chat.logs.find(([event]) => event === 'chat.failed')?.[1].message, `${'m'.repeat(118)} [`);
});

test('a refused interrupt, an unread command list and an unread account in the SDK\'s real shape log only the part before the stderr', async () => {
  const stopped = chatHarness();
  stopped.session.send('count');
  stopped.query.rejectControl = sdkExitError();
  await stopped.session.stop();
  assert.equal(stopped.logs.find(([event]) => event === 'chat.interrupt_failed')?.[1].message, SDK_EXIT);
  assertNoStderrLogged(stopped.logs);

  const unlisted = chatHarness({ commandsFailure: sdkExitError() });
  await flush();
  assert.equal(unlisted.logs.find(([event]) => event === 'chat.commands_unread')?.[1].message, SDK_EXIT);
  assertNoStderrLogged(unlisted.logs);

  const unread = chatHarness();
  unread.query.account = () => Promise.reject(sdkExitError());
  unread.query.emit({ type: 'system', subtype: 'init', permissionMode: 'default', apiKeySource: 'none' });
  await flush();
  await flush();
  assert.equal(unread.logs.find(([event]) => event === 'chat.auth_unread')?.[1].message, SDK_EXIT);
  assertNoStderrLogged(unread.logs);
});
