import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { keelCheckArgs, keelShowArgs } from '../src/main/keelArgs.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const SRC = path.join(REPO, 'src');
const CLIPBOARD = /clipboard/gi;
const QUOTED_PUSH_MERGE_APPROVE = /['"`](push|merge|approve)['"`]/g;
const PROCESS_SPAWNERS = /from 'node:child_process'|from 'node-pty'/;
const VENDORED_RENDERER_CLIPBOARD = {
  ClipboardEvent: 2,
  clipboard: 4,
  'clipboard.readText': 2,
  'clipboard.writeText': 2,
  clipboardData: 7,
  'clipboardData.getData': 1,
  'clipboardData.setData': 1,
};

function filesUnder(dir: string, extensions: readonly string[]): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => extensions.includes(path.extname(file)))
    .map((file) => path.join(dir, file));
}

function sourceFiles(): string[] {
  return filesUnder(SRC, ['.ts', '.tsx', '.html', '.css']);
}

function counted(text: string, pattern: RegExp): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [match] of text.matchAll(pattern)) counts[match] = (counts[match] ?? 0) + 1;
  return counts;
}

test('main alone writes the clipboard, once, with the fixed README commands; the renderer only reads the image files of a paste into the chat box', () => {
  const files = sourceFiles();
  assert.ok(files.length > 30);
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (path.relative(SRC, file) === 'renderer/chat/ChatView.tsx') {
      const pasteLines = text.split('\n').filter((line) => /clipboard/i.test(line));
      assert.deepEqual(pasteLines.map((line) => line.trim()), ["const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));"]);
      continue;
    }
    if (path.relative(SRC, file) !== 'main/index.ts') {
      assert.doesNotMatch(text, CLIPBOARD, path.relative(REPO, file));
      continue;
    }
    const lines = text.split("\n").filter((line) => /clipboard/i.test(line));
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /^import \{ app, BrowserWindow, clipboard, dialog,/);
    assert.equal(lines[1]!.trim(), 'copyCommands: () => clipboard.writeText(KEEL_README_COMMANDS),');
  }
});

test('the keel argv table builds only evidence check and evidence show', () => {
  assert.deepEqual(keelCheckArgs('/r'), ['evidence', 'check', '--repo', '/r']);
  assert.deepEqual(keelShowArgs('/r', null), ['evidence', 'show', '--repo', '/r']);
  assert.deepEqual(keelShowArgs('/r', 'rv-20261207T101712Z-f58ac8'), ['evidence', 'show', '--repo', '/r', '--root', 'rv-20261207T101712Z-f58ac8']);
  const table = readFileSync(path.join(SRC, 'main/keelArgs.ts'), 'utf8');
  assert.deepEqual([...table.matchAll(/'(evidence|check|show|approve|push|merge|test|update|gc)'/g)].map(([, word]) => word), ['evidence', 'check', 'evidence', 'show']);
});

test('only the known modules spawn processes, and every keel call takes its argv from the table', () => {
  const spawners = sourceFiles().filter((file) => PROCESS_SPAWNERS.test(readFileSync(file, 'utf8'))).map((file) => path.relative(SRC, file)).sort();
  assert.deepEqual(spawners, [
    'main/chat/chatProcess.ts',
    'main/codex/codexTurn.ts',
    'main/gateCheck.ts',
    'main/git.ts',
    'main/keelSetup.ts',
    'main/loginShell.ts',
    'main/nodePty.ts',
    'main/orphans.ts',
    'main/processControl.ts',
    'main/pullRequest.ts',
    'main/update/bundle.ts',
    'main/update/electronUpdater.ts',
  ]);
  const keelSetup = readFileSync(path.join(SRC, 'main/keelSetup.ts'), 'utf8');
  assert.equal((keelSetup.match(/execFile\(/g) ?? []).length, 1);
  for (const line of keelSetup.split('\n').filter((candidate) => /deps\.(run|openTerminal)\(/.test(candidate))) {
    assert.match(line, /deps\.run\(file, args, deps\.env\)|deps\.openTerminal\(openTerminalArgv\(script\)\)/, line.trim());
  }
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const line of text.split('\n').filter((candidate) => /\b(runKeel|run)\(keelPath/.test(candidate))) {
      assert.match(line, /keel(Check|Show)Args\(/, `${path.relative(REPO, file)}: ${line.trim()}`);
    }
  }
});

test('merge and approve never appear as a quoted argv word, push appears only in the git table (the allowed subcommand and the one entry), and the approve text lives only in the dialog text', () => {
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    const expected = path.relative(SRC, file) === 'main/git.ts' ? { "'push'": 2 } : {};
    assert.deepEqual(counted(text, QUOTED_PUSH_MERGE_APPROVE), expected, path.relative(REPO, file));
    if (/keel approve/.test(text)) assert.equal(path.relative(SRC, file), 'main/approvalDialog.ts');
  }
});

test('the built app: main writes the clipboard once and preload never; neither has a merge or approve argv, and main has the one push entry of the git table; the renderer holds only the pinned xterm clipboard code', (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-grep-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  execFileSync('npm', ['run', 'build', '--silent', '--', '--outDir', outDir, '--logLevel', 'error'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });

  const mainAndPreload = [...filesUnder(path.join(outDir, 'main'), ['.js']), ...filesUnder(path.join(outDir, 'preload'), ['.cjs'])];
  assert.equal(mainAndPreload.length, 2);
  for (const file of mainAndPreload) {
    const text = readFileSync(file, 'utf8');
    const expected = file.endsWith('.cjs') ? {} : { clipboard: 1, 'clipboard.writeText': 1 };
    assert.deepEqual(counted(text, /clipboard(?:\.writeText)?/g), expected, file);
    assert.deepEqual(counted(text, QUOTED_PUSH_MERGE_APPROVE), file.endsWith('.cjs') ? {} : { '"push"': 1 }, file);
  }

  const renderer = filesUnder(path.join(outDir, 'renderer'), ['.js']).map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.deepEqual(counted(renderer, /ClipboardEvent|clipboard(?:Data)?(?:\.(?:readText|writeText|getData|setData))?/g), VENDORED_RENDERER_CLIPBOARD);
  assert.deepEqual(counted(renderer, QUOTED_PUSH_MERGE_APPROVE), {});
});
