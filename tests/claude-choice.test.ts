import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';
import { binaryCandidates, binaryDirs, binaryPath, resolveBinaries } from '../src/main/binaries.ts';
import { CLAUDE_CHOICE_UNSIGNED, chooseClaudeAt, claudeChoiceRefusal, pickedClaudeFile, readClaudeFileFacts } from '../src/main/claudeChoice.ts';
import { chooseClaudeRefusal, claudeChoiceNote } from '../src/renderer/state/claudeChoiceText.ts';

const RUNNABLE = { isFile: true, isExecutable: true };
const NVM_CLAUDE = '/Users/owner/.nvm/versions/node/v24.1.0/bin/claude';

test('only an absolute, runnable file named claude is accepted as the claude to run', () => {
  assert.equal(claudeChoiceRefusal(NVM_CLAUDE, RUNNABLE), null);
  assert.equal(claudeChoiceRefusal('bin/claude', RUNNABLE), 'The chosen path is not absolute.');
  assert.equal(claudeChoiceRefusal('/Users/owner/bin/run-me.sh', RUNNABLE), 'binnacle runs only a file named claude. The chosen file is named run-me.sh.');
  assert.equal(claudeChoiceRefusal('/Users/owner/bin/claude-wrapper', RUNNABLE), 'binnacle runs only a file named claude. The chosen file is named claude-wrapper.');
  assert.equal(claudeChoiceRefusal('/Applications/claude', { isFile: false, isExecutable: true }), 'The chosen path is not a file.');
  assert.equal(claudeChoiceRefusal('/Users/owner/Downloads/claude', { isFile: true, isExecutable: false }), 'The chosen file has no execute permission.');
});

test('a refused file is never saved, and a choice that could not be signed is reported as not saved', async () => {
  const saved: string[] = [];
  const save = (file: string) => {
    saved.push(file);
    return 'saved' as const;
  };
  assert.deepEqual(await chooseClaudeAt('/tmp/evil.sh', { facts: async () => RUNNABLE, save }), { status: 'refused', reason: 'binnacle runs only a file named claude. The chosen file is named evil.sh.' });
  assert.deepEqual(saved, []);
  assert.deepEqual(await chooseClaudeAt(NVM_CLAUDE, { facts: async () => RUNNABLE, save }), { status: 'chosen', path: NVM_CLAUDE });
  assert.deepEqual(saved, [NVM_CLAUDE]);
  assert.deepEqual(await chooseClaudeAt(NVM_CLAUDE, { facts: async () => RUNNABLE, save: () => 'unsigned' }), { status: 'refused', reason: CLAUDE_CHOICE_UNSIGNED });
  assert.deepEqual(await chooseClaudeAt(NVM_CLAUDE, { facts: async () => RUNNABLE, save: () => 'not_written' }), {
    status: 'refused',
    reason: 'binnacle could not write this choice to its state file. Nothing was saved.',
  });
});

test('a chosen claude is tried before the usual paths, puts its folder on the session PATH after the pinned node folder, and falls back when it cannot be run', async () => {
  assert.deepEqual(binaryCandidates('/Users/owner', NVM_CLAUDE).claude, [NVM_CLAUDE, '/Users/owner/.local/bin/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/Users/owner/.claude/local/claude']);
  assert.deepEqual(binaryCandidates('/Users/owner', '/usr/local/bin/claude').claude, ['/usr/local/bin/claude', '/Users/owner/.local/bin/claude', '/opt/homebrew/bin/claude', '/Users/owner/.claude/local/claude']);
  assert.deepEqual(binaryCandidates('/Users/owner', NVM_CLAUDE).keel, binaryCandidates('/Users/owner').keel);
  assert.deepEqual(binaryCandidates('/Users/owner', NVM_CLAUDE).node, binaryCandidates('/Users/owner').node);

  const withChoice = await resolveBinaries('/Users/owner', async (file) => [NVM_CLAUDE, '/opt/homebrew/bin/claude'].includes(file), NVM_CLAUDE);
  assert.equal(binaryPath(withChoice, 'claude'), NVM_CLAUDE);
  assert.deepEqual(binaryDirs(withChoice), ['/Users/owner/.nvm/versions/node/v24.1.0/bin']);

  const withNode = await resolveBinaries('/Users/owner', async (file) => [NVM_CLAUDE, '/opt/homebrew/bin/node'].includes(file), NVM_CLAUDE);
  assert.deepEqual(binaryDirs(withNode), ['/opt/homebrew/bin', '/Users/owner/.nvm/versions/node/v24.1.0/bin']);

  const choiceGone = await resolveBinaries('/Users/owner', async (file) => file === '/opt/homebrew/bin/claude', NVM_CLAUDE);
  assert.equal(binaryPath(choiceGone, 'claude'), '/opt/homebrew/bin/claude');
  assert.equal(choiceGone.find((binary) => binary.name === 'claude')?.searched[0], NVM_CLAUDE);
});

test('the note says when a choice waits for a restart, when it was cleared, and when it could not be run at start', () => {
  assert.equal(claudeChoiceNote({ saved: null, atStart: null }, '/opt/homebrew/bin/claude'), null);
  assert.equal(claudeChoiceNote({ saved: NVM_CLAUDE, atStart: NVM_CLAUDE }, NVM_CLAUDE), null);
  assert.equal(claudeChoiceNote({ saved: NVM_CLAUDE, atStart: null }, '/opt/homebrew/bin/claude'), `binnacle runs ${NVM_CLAUDE} from its next start. Quit binnacle and open it again.`);
  assert.equal(claudeChoiceNote({ saved: NVM_CLAUDE, atStart: null }, null), `binnacle runs ${NVM_CLAUDE} once you press Check again on the Setup needed screen.`);
  assert.equal(claudeChoiceNote({ saved: null, atStart: NVM_CLAUDE }, null), 'binnacle looks in the usual paths once you press Check again on the Setup needed screen.');
  assert.equal(claudeChoiceNote({ saved: null, atStart: NVM_CLAUDE }, NVM_CLAUDE), 'binnacle looks in the usual paths from its next start. Quit binnacle and open it again.');
  assert.equal(claudeChoiceNote({ saved: NVM_CLAUDE, atStart: NVM_CLAUDE }, '/opt/homebrew/bin/claude'), `${NVM_CLAUDE} could not be run when binnacle started, so binnacle looked in the usual paths.`);
  assert.equal(chooseClaudeRefusal({ status: 'cancelled' }), null);
  assert.equal(chooseClaudeRefusal({ status: 'chosen', path: NVM_CLAUDE }), null);
  assert.equal(chooseClaudeRefusal({ status: 'refused', reason: 'The chosen path is not a file.' }), 'The chosen path is not a file.');
});

test('the control offers Choose claude…, and Use the usual paths only while a choice is saved', async () => {
  const { ClaudeChoice } = await importTsx<{ ClaudeChoice: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/ClaudeChoice.tsx');
  const buttons = (choice: { saved: string | null; atStart: string | null }) =>
    [...renderToStaticMarkup(createElement(ClaudeChoice, { choice, claudeInUse: null, onChoose: async () => ({ status: 'cancelled' }), onClear: () => {} })).matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]);
  assert.deepEqual(buttons({ saved: null, atStart: null }), ['Choose claude…']);
  assert.deepEqual(buttons({ saved: NVM_CLAUDE, atStart: null }), ['Choose claude…', 'Use the usual paths']);
  const waiting = renderToStaticMarkup(createElement(ClaudeChoice, { choice: { saved: NVM_CLAUDE, atStart: null }, claudeInUse: null, onChoose: async () => ({ status: 'cancelled' }), onClear: () => {} }));
  const control = readFileSync(new URL('../src/renderer/components/ClaudeChoice.tsx', import.meta.url), 'utf8');
  assert.match(
    control,
    /void onClear\(\)\.then\(\(cleared\) => \{\n\s+if \(cleared\.status === 'refused'\) setResult\(cleared\);\n\s+else chooseButton\.current\?\.focus\(\);/,
    'Use the usual paths removes itself once the choice is cleared, so focus goes to Choose claude…; a refused clear shows its reason and keeps the button',
  );
  assert.match(waiting, /<p class="sheet-text" role="status">binnacle runs \/Users\/owner\/\.nvm\/versions\/node\/v24\.1\.0\/bin\/claude once you press Check again on the Setup needed screen\.<\/p>/);
});

test('a cancelled or empty file dialog picks nothing, and a file that cannot be read counts as not a runnable file', async () => {
  assert.equal(pickedClaudeFile({ canceled: true, filePaths: [NVM_CLAUDE] }), null);
  assert.equal(pickedClaudeFile({ canceled: false, filePaths: [] }), null);
  assert.equal(pickedClaudeFile({ canceled: false, filePaths: [NVM_CLAUDE, '/tmp/other/claude'] }), NVM_CLAUDE);

  assert.deepEqual(await readClaudeFileFacts(NVM_CLAUDE, { isFile: async () => true, isExecutable: async () => true }), { isFile: true, isExecutable: true });
  assert.deepEqual(await readClaudeFileFacts(NVM_CLAUDE, { isFile: async () => true, isExecutable: async () => false }), { isFile: true, isExecutable: false });
  const missing = async (): Promise<boolean> => {
    throw new Error('ENOENT');
  };
  assert.deepEqual(await readClaudeFileFacts(NVM_CLAUDE, { isFile: missing, isExecutable: async () => true }), { isFile: false, isExecutable: false });
});

test('the control shows a status line and a refusal line only when there is one, and its texts are the written ones', async () => {
  const { ClaudeChoice, ClaudeChoiceMessages } = await importTsx<{ ClaudeChoice: FunctionComponent<Record<string, unknown>>; ClaudeChoiceMessages: FunctionComponent<{ note: string | null; refusal: string | null }> }>('src/renderer/components/ClaudeChoice.tsx');
  const fresh = renderToStaticMarkup(createElement(ClaudeChoice, { choice: { saved: null, atStart: null }, claudeInUse: null, onChoose: async () => ({ status: 'cancelled' }), onClear: () => {} }));
  assert.doesNotMatch(fresh, /role="status"|role="alert"/);
  assert.match(fresh, /<p class="sheet-text">If claude is installed somewhere else, choose the file\. binnacle asks macOS for it and runs only a file named claude\.<\/p>/);
  assert.equal(renderToStaticMarkup(createElement(ClaudeChoiceMessages, { note: null, refusal: null })), '');
  assert.equal(
    renderToStaticMarkup(createElement(ClaudeChoiceMessages, { note: null, refusal: 'The chosen path is not a file.' })),
    '<p class="sheet-text claude-choice-refusal" role="alert">The chosen path is not a file.</p>',
  );
  assert.equal(
    CLAUDE_CHOICE_UNSIGNED,
    'binnacle could not sign this choice so that it holds after a restart: its Keychain item is unavailable, or this is a development build, which keeps no signing key. Nothing was saved.',
  );
});
