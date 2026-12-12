import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canCreateSession,
  cardHasUserActions,
  classifyTrustTier,
  GATE_BADGE_CODES,
  hasChangedDataDir,
  refusalText,
  settingsNextStepText,
  sessionTabMark,
  worktreeActivityMark,
} from '../src/renderer/state/viewModel.ts';
import { GATE_BADGES } from '../src/shared/types.ts';

test('the badge list is exactly the SCREENS list in its order', () => {
  assert.deepEqual(GATE_BADGES, [
    'unknown',
    'ungated',
    'NEEDS_FIXES',
    'needs approval',
    'approval recorded',
    'auto-merge PASS*',
    'push-ready*',
    'not ready',
    'ungated (keel not installed)',
    'ungated (keel link drift)',
  ]);
  assert.deepEqual(Object.keys(GATE_BADGE_CODES), [...GATE_BADGES]);
});

test('every rail code is letters, with the asterisk of its badge, and no two badges share one; an ungated worktree reads UG, never a bare dash placeholder', () => {
  assert.equal(GATE_BADGE_CODES.ungated, 'UG');
  assert.equal(GATE_BADGE_CODES['approval recorded'], 'AR');
  for (const badge of GATE_BADGES) {
    if (badge === 'unknown') continue;
    assert.match(GATE_BADGE_CODES[badge], /^[A-Z]{2,3}\*?$/, badge);
  }
  assert.equal(new Set(Object.values(GATE_BADGE_CODES)).size, GATE_BADGES.length);
});

test('waiting for input and needs approval never share a word', () => {
  const waiting = worktreeActivityMark([{ phase: 'waiting', estimated: true }]).label;
  const approvalWords = 'needs approval'.split(' ');
  assert.equal(waiting, 'waiting for your input');
  assert.equal(
    approvalWords.some((word) => waiting.split(' ').includes(word)),
    false,
  );
});

test('the worktree activity mark follows ● before ▲ before ◌', () => {
  const waiting = { phase: 'waiting', estimated: true } as const;
  const failed = { phase: 'error', message: 'spawn failed' } as const;
  const working = { phase: 'working' } as const;
  assert.equal(worktreeActivityMark([working, failed, waiting]).mark, '●');
  assert.equal(worktreeActivityMark([working, failed]).mark, '▲');
  assert.equal(worktreeActivityMark([{ phase: 'starting' }]).mark, '◌');
  const refused = { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: 'dev build' } } as const;
  assert.deepEqual(worktreeActivityMark([working, refused]), { mark: '▲', label: 'a session was refused at start' });
  assert.deepEqual(worktreeActivityMark([refused, failed]), { mark: '▲', label: 'a session failed' });
  assert.deepEqual(worktreeActivityMark([{ phase: 'stopped', finding: { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } }]), { mark: '▲', label: 'a session failed' });
  assert.equal(worktreeActivityMark([{ phase: 'ended', exitCode: 0 }]).mark, '');
});

test('each failure has its own word under one ▲ shape', () => {
  const finding = { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } as const;
  assert.deepEqual(sessionTabMark({ phase: 'error', message: 'x' }), { mark: '▲', label: 'error' });
  assert.deepEqual(sessionTabMark({ phase: 'refused', refusal: { kind: 'settings', finding } }), { mark: '▲', label: 'refused at start' });
  assert.deepEqual(sessionTabMark({ phase: 'stopped', finding }), { mark: '▲', label: 'stopped by settings watcher' });
});

test('refused and stopped sessions mark the worktree ▲ unless one waits', () => {
  const finding = { kind: 'forbidden_env', file: '/f', variable: 'PATH' } as const;
  const stopped = { phase: 'stopped', finding } as const;
  const refused = { phase: 'refused', refusal: { kind: 'dev_build', gate: 'gated', detail: 'x' } } as const;
  assert.equal(worktreeActivityMark([{ phase: 'working' }, stopped]).mark, '▲');
  assert.equal(worktreeActivityMark([refused]).mark, '▲');
  assert.equal(worktreeActivityMark([refused, { phase: 'waiting', estimated: true }]).mark, '●');
});

test('refusal text names the file and variable, or the dev build rule', () => {
  const settings = refusalText({ kind: 'settings', finding: { kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' } });
  assert.equal(settings.detail, 'NODE_OPTIONS in /wt/.claude/settings.local.json');
  const dev = refusalText({ kind: 'dev_build', gate: 'unknown', detail: 'exit 2: usage' });
  assert.equal(dev.title, 'Dev build cannot host sessions on gated repos. Use the packaged build.');
  assert.match(dev.detail, /unknown \(exit 2: usage\)/);
});

test('a keel refusal names its cause: not installed, link drift, or the settings file that turns keel off', () => {
  const listed = { kind: 'keel_missing', reason: 'listed', detail: 'acme/app' } as const;
  assert.match(refusalText({ ...listed, cause: 'not_installed', causeDetail: 'keel CLI' }).title, /^keel is not installed/);
  const drift = refusalText({ ...listed, cause: 'link_drift', causeDetail: 'exit 1 (drift)' });
  assert.match(drift.title, /links have drifted \(exit 1 \(drift\)\).*~\/git\/keel\/bin\/link --check/);
  assert.doesNotMatch(drift.title, /not installed/);
  const project = refusalText({ ...listed, cause: 'project_disabled', causeDetail: '/wt/.claude/settings.local.json' });
  assert.match(project.title, /^\/wt\/\.claude\/settings\.local\.json turns keel@keel off/);
  assert.match(project.detail, /acme\/app/);
  const stopped = refusalText({ kind: 'settings', finding: { kind: 'keel_plugin_disabled', file: '/wt/.claude/settings.json' } });
  assert.equal(stopped.detail, 'enabledPlugins["keel@keel"] in /wt/.claude/settings.json turns keel off for this worktree');
  const hooksOff = refusalText({ kind: 'settings', finding: { kind: 'hooks_disabled', file: '/wt/.claude/settings.local.json' } });
  assert.deepEqual(hooksOff, { title: 'A settings file turns every hook off', detail: "disableAllHooks in /wt/.claude/settings.local.json turns every hook off, keel's included" });
  const refusedAtStart = refusalText({ ...listed, cause: 'hooks_disabled', causeDetail: '/wt/.claude/settings.json' });
  assert.match(refusedAtStart.title, /^disableAllHooks in \/wt\/\.claude\/settings\.json turns every hook off, so this session would run without keel hooks\.$/);
  assert.match(refusedAtStart.detail, /acme\/app/);
});

test('the tab mark labels the waiting state as estimated and the ended state with its exit code', () => {
  assert.equal(sessionTabMark({ phase: 'waiting', estimated: true }).label, 'waiting for input (estimated)');
  assert.deepEqual(sessionTabMark({ phase: 'ended', exitCode: 3 }), { mark: '■', label: 'ended (exit 3)' });
  assert.deepEqual(sessionTabMark({ phase: 'starting' }), { mark: '', label: 'starting…' });
});

test('canCreateSession refuses at the cap and refuses gated repos in a dev build', () => {
  assert.deepEqual(canCreateSession(8, 8, false, false), { allowed: false, reason: '8/8 running' });
  assert.equal(canCreateSession(0, 8, true, true).allowed, false);
  assert.deepEqual(canCreateSession(7, 8, false, true), { allowed: true });
});

test('only permission and question cards carry user actions', () => {
  assert.equal(cardHasUserActions('blocked'), false);
  assert.equal(cardHasUserActions('message'), false);
  assert.equal(cardHasUserActions('permission'), true);
  assert.equal(cardHasUserActions('question'), true);
});

test('trust tiers, data dir changes and the memory warning follow their thresholds', () => {
  assert.equal(classifyTrustTier('approval'), 'signed');
  assert.equal(classifyTrustTier('verdict'), 'keel_judgment');
  assert.equal(classifyTrustTier('count'), 'unverified');

  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: null }]), false);
  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: null, previous: null }]), false);
  assert.equal(hasChangedDataDir([{ name: 'KEEL_DATA_DIR', current: '/a', previous: null }]), true);
});

test('a session refused over unconfirmed plugin directories says to confirm the value, not to fix the file, and does not claim an earlier confirmation', () => {
  const pending = { kind: 'plugin_dirs_unconfirmed', file: '/Users/o/.claude/settings.json', value: '/Users/o/plugins' } as const;
  assert.equal(refusalText({ kind: 'settings', finding: pending }).detail, 'CLAUDE_CODE_PLUGIN_DIRS in /Users/o/.claude/settings.json is not a value you confirmed');
  assert.equal(settingsNextStepText(pending), 'No Retry and no automatic restart. Confirm the value in the confirmation sheet, or change the file, then open a new session.');
  assert.equal(settingsNextStepText({ kind: 'forbidden_env', file: '/wt/.claude/settings.local.json', variable: 'NODE_OPTIONS' }), 'No Retry and no automatic restart. After fixing the file, open a new session.');
});

test('an open shell tab is live, draws an open circle on its tab and gives its worktree no activity mark; the row says how many Shell tabs are open', async () => {
  const { isLiveSession } = await import('../src/renderer/state/viewModel.ts');
  const open = { phase: 'open' } as const;
  assert.equal(isLiveSession(open), true);
  assert.deepEqual(sessionTabMark(open), { mark: '○', label: 'open' });
  assert.deepEqual(worktreeActivityMark([open]), { mark: '', label: '1 Shell tab open' });
  assert.deepEqual(worktreeActivityMark([open, { phase: 'ended', exitCode: 0 }, open]), { mark: '', label: '2 Shell tabs open' });
  assert.deepEqual(worktreeActivityMark([{ phase: 'ended', exitCode: 0 }]), { mark: '', label: 'no session activity' });
  assert.deepEqual(worktreeActivityMark([]), { mark: '', label: 'no session activity' });
  assert.deepEqual(worktreeActivityMark([open, { phase: 'working' }]).label, 'working');
});

test('a Shell with a command in its foreground draws the working mark on its tab and its worktree row, named as a Shell command, and an agent state still wins the row', async () => {
  const { tabPhaseClass, SHELL_BUSY_TEXT, SHELL_BUSY_ROW_TEXT } = await import('../src/renderer/state/viewModel.ts');
  const busy = { phase: 'open', busy: true } as const;
  const idle = { phase: 'open' } as const;
  assert.deepEqual(sessionTabMark(busy), { mark: '◌', label: 'running a command' });
  assert.deepEqual(sessionTabMark(idle), { mark: '○', label: 'open' });
  assert.deepEqual([SHELL_BUSY_TEXT, SHELL_BUSY_ROW_TEXT], ['running a command', 'a Shell is running a command']);
  assert.deepEqual(worktreeActivityMark([idle, busy]), { mark: '◌', label: 'a Shell is running a command' });
  assert.deepEqual(worktreeActivityMark([idle, idle]), { mark: '', label: '2 Shell tabs open' });
  assert.deepEqual(worktreeActivityMark([busy, { phase: 'working' }]), { mark: '◌', label: 'working' });
  assert.deepEqual(worktreeActivityMark([busy, { phase: 'waiting', estimated: false }]).mark, '●');
  assert.deepEqual(worktreeActivityMark([busy, { phase: 'error', message: 'x' }]).mark, '▲');
  assert.deepEqual([tabPhaseClass(busy), tabPhaseClass(idle), tabPhaseClass({ phase: 'working' }), tabPhaseClass({ phase: 'ended', exitCode: 0 })], ['phase-working', 'phase-open', 'phase-working', 'phase-ended']);
  const tabBar = (await import('node:fs')).readFileSync(new URL('../src/renderer/components/SessionTabBar.tsx', import.meta.url), 'utf8');
  assert.ok(tabBar.includes("<span className={`session-tab ${active ? 'active' : ''} ${tabPhaseClass(session.state)}`}>"));
});
