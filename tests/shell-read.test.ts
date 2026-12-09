import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { chatQueryOptions } from '../src/main/chat/chatQuery.ts';
import { READ_SHELL_TOOL, SHELL_TOOL_SERVER, shellTabsReport } from '../src/main/chat/shellTool.ts';
import { DEFAULT_SHELL_LINES, MAX_SHELL_LINES, SHELL_OUTPUT_MAX_CHARS, ShellOutput, plainTerminalText } from '../src/main/shellOutput.ts';

const ESC = '\u001b';

test('terminal output is read as plain text: colors, titles and cursor codes are dropped, a carriage return keeps what was drawn last and a backspace removes a character', () => {
  assert.equal(plainTerminalText(`${ESC}[1;32mok${ESC}[0m done\r\n`), 'ok done\n');
  assert.equal(plainTerminalText(`${ESC}]0;title\u0007$ ls\r\n${ESC}]7;file://host/x${ESC}\\a.txt\r\n`), '$ ls\na.txt\n');
  assert.equal(plainTerminalText('10%\r50%\r100%\r\n'), '100%\n');
  assert.equal(plainTerminalText('gti\b\bit status\r\n'), 'git status\n');
  assert.equal(plainTerminalText(`${ESC}(B${ESC}[?2004hprompt\u0007 `), 'prompt ');
});

test('shell output keeps only its newest characters and hands back the last lines asked for', () => {
  const output = new ShellOutput();
  for (let line = 1; line <= 5; line += 1) output.append(`line ${line}\r\n`);
  assert.equal(output.lastLines(2), 'line 4\nline 5');
  assert.equal(output.lastLines(50), 'line 1\nline 2\nline 3\nline 4\nline 5');

  const long = new ShellOutput();
  long.append('x'.repeat(SHELL_OUTPUT_MAX_CHARS));
  long.append('\nnewest');
  assert.equal(long.lastLines(2), 'newest');

  const cutMidSequence = new ShellOutput();
  cutMidSequence.append(`\u001b]0;${'t'.repeat(SHELL_OUTPUT_MAX_CHARS)}\u0007\nwhole line`);
  assert.equal(cutMidSequence.lastLines(5), 'whole line');

  const erased = `${'a'.repeat(80_000)}${'\b'.repeat(80_000)}done`;
  const startedAt = performance.now();
  assert.equal(plainTerminalText(erased), 'done');
  assert.ok(performance.now() - startedAt < 500, 'erasing 80,000 characters is one pass');
  assert.deepEqual([DEFAULT_SHELL_LINES, MAX_SHELL_LINES], [200, 2000]);
});

test('the report names each shell tab with its state and says so when the worktree has none', () => {
  assert.equal(shellTabsReport([]), 'No shell tab is open in this worktree.');
  assert.equal(
    shellTabsReport([
      { label: 'Shell 1', exitCode: null, text: '$ npm test\nok' },
      { label: 'Shell 2', exitCode: 1, text: '' },
    ]),
    '## Shell 1 (open)\n$ npm test\nok\n\n## Shell 2 (ended, exit 1)\n(no output)',
  );
});

test('a chat gets one binnacle tool that reads the shell tabs of its worktree and none that types into them', async () => {
  const asked: number[] = [];
  const options = chatQueryOptions({
    sessionId: '11111111-2222-4333-8444-000000000001',
    resume: false,
    cwd: '/Users/owner/git/app',
    claudePath: '/Users/owner/.local/bin/claude',
    env: {},
    askOwner: async () => ({ behavior: 'deny', message: 'test' }),
    spawn: () => assert.fail('not spawned'),
    readShellTabs: (lines) => {
      asked.push(lines);
      return [{ label: 'Shell 1', exitCode: null, text: 'hello' }];
    },
  });
  assert.deepEqual(Object.keys(options.mcpServers ?? {}), [SHELL_TOOL_SERVER]);
  const server = options.mcpServers![SHELL_TOOL_SERVER]!;
  assert.equal(server.type, 'sdk');
  const registered = (server as unknown as { instance: { _registeredTools: Record<string, { handler: (args: object, extra: object) => Promise<{ content: Array<{ text: string }> }>; annotations?: { readOnlyHint?: boolean } }> } }).instance._registeredTools;
  assert.deepEqual(Object.keys(registered), [READ_SHELL_TOOL]);
  assert.equal(registered[READ_SHELL_TOOL]!.annotations?.readOnlyHint, true);
  assert.equal((await registered[READ_SHELL_TOOL]!.handler({}, {})).content[0]!.text, '## Shell 1 (open)\nhello');

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([(server as unknown as { instance: { connect: (transport: unknown) => Promise<void> } }).instance.connect(serverSide), client.connect(clientSide)]);
  const listed = (await client.listTools()).tools;
  assert.deepEqual(listed.map((listedTool) => [listedTool.name, Object.keys(listedTool.inputSchema.properties ?? {}), listedTool.inputSchema.required ?? []]), [[READ_SHELL_TOOL, ['lines'], []]]);
  const called = await client.callTool({ name: READ_SHELL_TOOL, arguments: { lines: 5 } });
  assert.deepEqual(called.content, [{ type: 'text', text: '## Shell 1 (open)\nhello' }]);
  assert.equal((await client.callTool({ name: READ_SHELL_TOOL, arguments: { lines: 0 } })).isError, true);
  await client.close();
  await registered[READ_SHELL_TOOL]!.handler({ lines: 30 }, {});
  assert.deepEqual(asked, [200, 5, 30]);
});
