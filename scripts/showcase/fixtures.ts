import { fileEditFrom, permissionInputPreview, sessionAllowKey, toolCallItem, toolTarget } from '../../src/main/chat/chatItems.ts';
import { sentMessageText } from '../../src/main/chat/sessionSend.ts';
import type { ChatAuth } from '../../src/shared/auth.ts';
import type { ChatControls, ChatItem } from '../../src/shared/chat.ts';
import type { SessionDelivery } from '../../src/shared/delivery.ts';
import type { DiffFile, DiffSummary, FileDiff } from '../../src/shared/diff.ts';
import type { GateSnapshot, GateView, GitReading } from '../../src/shared/gate.ts';
import type { RegistryRowChange } from '../../src/shared/registryRows.ts';
import type { AppMetrics, AppSnapshot, BaseBranchList, BinaryView, ProjectView, SessionState, SessionView } from '../../src/shared/ipc.ts';
import { passNoticeText, waitingNoticeText, type Notice } from '../../src/shared/notice.ts';
import { DEFAULT_PREFERENCES } from '../../src/shared/preferences.ts';
import type { ProgressList } from '../../src/shared/progress.ts';
import type { UpdateState } from '../../src/shared/update.ts';
import { INCLUDED_PATHS_SHOWN, TOO_MANY_INCLUDED, type IncludePlan } from '../../src/shared/worktreeInclude.ts';

const HOME = '/Users/dev';
const WEB_APP_ROOT = `${HOME}/code/web-app`;
const DOCS_ROOT = `${HOME}/code/docs-site`;

export const WORKTREE = {
  webMain: 'wt-web-main',
  featLogin: 'wt-feat-login',
  fixCart: 'wt-fix-cart-total',
  choreDeps: 'wt-chore-deps',
  spikeSearch: 'wt-spike-search',
  docsMain: 'wt-docs-main',
  docsNav: 'wt-docs-nav',
} as const;

export const SESSION = {
  loginChat: 'chat-feat-login',
  loginTerminal: 'term-feat-login',
  cardsChat: 'chat-cards',
  cartTerminal: 'term-fix-cart',
  cartChat: 'chat-fix-cart',
  editsChat: 'chat-file-edits',
  docsTerminal: 'term-docs-nav',
  docsChat: 'chat-docs-nav',
  coordinatingChat: 'chat-coordinating',
  cartCodex: 'codex-fix-cart',
} as const;

export interface SceneStateEvent {
  sessionId: string;
  state: SessionState;
}

export interface SceneFocus {
  worktreeId: string;
  sessionId: string;
  collapsedProjects?: readonly string[];
  stateEvents?: readonly SceneStateEvent[];
  bigFileFirst?: boolean;
  modeFiles?: boolean;
  sceneSessions?: readonly SessionView[];
  registryChanges?: readonly RegistryRowChange[];
  included?: IncludePlan;
  claudeMissing?: boolean;
  notices?: readonly Notice[];
  update?: UpdateState;
}

const UNSEEN_STATE_EVENTS: readonly SceneStateEvent[] = [
  { sessionId: SESSION.loginTerminal, state: { phase: 'waiting', estimated: true } },
  { sessionId: SESSION.cartChat, state: { phase: 'waiting', estimated: false } },
  { sessionId: SESSION.docsChat, state: { phase: 'working' } },
  { sessionId: SESSION.docsChat, state: { phase: 'waiting', estimated: false } },
];

const DOCS_REGISTRY_CHANGES: readonly RegistryRowChange[] = [
  { origin: 'owner/docs-site', seenAt: '2026-12-07T10:38:00', kind: 'changed', fields: [{ name: 'gate', previous: 'code', current: 'off' }, { name: 'auto_merge', previous: 'false', current: 'true' }] },
  { origin: 'owner/docs-site', seenAt: '2026-12-07T10:41:00', kind: 'removed', fields: [{ name: 'gate', previous: 'off', current: null }, { name: 'integration_base', previous: 'main', current: null }, { name: 'auto_merge', previous: 'true', current: null }] },
];

const WEB_APP_REGISTRY_CHANGES: readonly RegistryRowChange[] = [
  { origin: 'owner/web-app', seenAt: '2026-12-07T10:40:00', kind: 'changed', fields: [{ name: 'push_approval', previous: 'true', current: 'false' }, { name: 'auto_merge', previous: 'false', current: 'true' }] },
];

const SENT_BY_CHAT_SESSIONS: readonly SessionView[] = [
  { id: SESSION.coordinatingChat, worktreeId: WORKTREE.fixCart, kind: 'chat', label: 'Chat 3', state: { phase: 'waiting', estimated: false } },
  { id: SESSION.cartCodex, worktreeId: WORKTREE.fixCart, kind: 'codex', label: 'Codex 1', state: { phase: 'waiting', estimated: false } },
];

const MANY_INCLUDED_PATHS = ['.env', '.env.local', '.env.test', 'config/local.json', 'config/secrets.json', 'certs/dev.pem', 'certs/dev-key.pem', 'data/seed.sqlite', 'data/fixtures.json', 'tools/licence.key', 'tools/tokens.json'];
const MANY_INCLUDED: IncludePlan = { kind: 'copy', count: MANY_INCLUDED_PATHS.length, paths: MANY_INCLUDED_PATHS.slice(0, INCLUDED_PATHS_SHOWN) };

const LOGIN_CHAIN = 'rv-20261207T101712Z-f58ac8';

const BANNER_NOTICES: readonly Notice[] = [
  { text: passNoticeText('web-app', LOGIN_CHAIN), target: { kind: 'gate', worktreeId: WORKTREE.featLogin } },
  { text: waitingNoticeText('fix-cart-total', 'finished_turn'), target: { kind: 'session', worktreeId: WORKTREE.fixCart, sessionId: SESSION.cartChat }, goesWhenViewed: true },
];

export const SCENES: Readonly<Record<string, SceneFocus>> = {
  workspace: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat },
  setup: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, claudeMissing: true },
  banners: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, notices: BANNER_NOTICES, update: { phase: 'ready', version: '0.2.0', notes: 'Sidebar rows keep short names whole under the pointer. Settings shows its fields in one column.' } },
  cards: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.cardsChat },
  terminal: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginTerminal },
  ungated: { worktreeId: WORKTREE.docsNav, sessionId: SESSION.docsTerminal },
  tools: { worktreeId: WORKTREE.fixCart, sessionId: SESSION.cartChat },
  edits: { worktreeId: WORKTREE.fixCart, sessionId: SESSION.editsChat },
  restored: { worktreeId: WORKTREE.docsNav, sessionId: SESSION.docsChat },
  unseen: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, collapsedProjects: [DOCS_ROOT], stateEvents: UNSEEN_STATE_EVENTS },
  bigDiff: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginTerminal, bigFileFirst: true },
  diffModes: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginTerminal, modeFiles: true },
  sentByChat: { worktreeId: WORKTREE.fixCart, sessionId: SESSION.coordinatingChat, sceneSessions: SENT_BY_CHAT_SESSIONS },
  registryChanged: { worktreeId: WORKTREE.docsNav, sessionId: SESSION.docsTerminal, registryChanges: DOCS_REGISTRY_CHANGES },
  registryChangedGated: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, registryChanges: WEB_APP_REGISTRY_CHANGES },
  includeMany: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, included: MANY_INCLUDED },
  includeRefused: { worktreeId: WORKTREE.featLogin, sessionId: SESSION.loginChat, included: { kind: 'refused', reason: TOO_MANY_INCLUDED } },
};

const AUTH: ChatAuth = {
  kind: 'account',
  apiKeySource: 'none',
  subscriptionType: 'max',
  apiProvider: 'firstParty',
  tokenSource: 'claude.ai',
  email: 'dev@example.com',
};

const PROJECTS: ProjectView[] = [
  {
    id: 'p-web-app',
    name: 'web-app',
    root: WEB_APP_ROOT,
    problem: null,
    worktrees: [
      { id: WORKTREE.webMain, path: WEB_APP_ROOT, branch: 'main', head: '3f9a3d5c' },
      { id: WORKTREE.featLogin, path: `${WEB_APP_ROOT}.worktrees/feat-login`, branch: 'feat-login', head: '7d05dee1' },
      { id: WORKTREE.fixCart, path: `${WEB_APP_ROOT}.worktrees/fix-cart-total`, branch: 'fix-cart-total', head: '46c2ffc0' },
      { id: WORKTREE.choreDeps, path: `${WEB_APP_ROOT}.worktrees/chore-deps`, branch: 'chore-deps', head: 'bd303ca9' },
      { id: WORKTREE.spikeSearch, path: `${WEB_APP_ROOT}.worktrees/spike-search`, branch: 'spike-search', head: '911edb4a', folderGone: true },
    ],
  },
  {
    id: 'p-docs-site',
    name: 'docs-site',
    root: DOCS_ROOT,
    problem: null,
    worktrees: [
      { id: WORKTREE.docsMain, path: DOCS_ROOT, branch: 'main', head: 'cd5bdb62' },
      { id: WORKTREE.docsNav, path: `${DOCS_ROOT}.worktrees/nav-redesign`, branch: 'nav-redesign', head: '468dad37' },
    ],
  },
];

const CONTROLS: ChatControls = {
  commands: [
    { name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '<optional instructions>' },
    { name: 'context', description: 'Show what is using the context window', argumentHint: '' },
    { name: 'cost', description: 'Show the total cost and duration of this chat', argumentHint: '' },
    { name: 'keel:lens-review', description: 'Code review of a ready candidate', argumentHint: '' },
    { name: 'security-review', description: 'Complete a security review of the pending changes', argumentHint: '' },
  ],
  models: [
    { value: 'opus', label: 'Opus', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { value: 'sonnet', label: 'Sonnet', resolvedModel: 'claude-sonnet-5-5', effortLevels: ['low', 'medium', 'high'] },
    { value: 'haiku', label: 'Haiku', resolvedModel: 'claude-haiku-5-5', effortLevels: [] },
  ],
  model: null,
  effort: null,
  runningModel: 'claude-opus-5-5',
};

const SESSIONS: SessionView[] = [
  { id: SESSION.loginChat, worktreeId: WORKTREE.featLogin, kind: 'chat', label: 'Chat 1', state: { phase: 'waiting', estimated: false }, auth: AUTH, controls: CONTROLS, usage: { costUsd: 1.84, inputTokens: 412_300, outputTokens: 6120 } },
  { id: SESSION.loginTerminal, worktreeId: WORKTREE.featLogin, kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'working' } },
  { id: SESSION.cardsChat, worktreeId: WORKTREE.featLogin, kind: 'chat', label: 'Chat 2', state: { phase: 'waiting', estimated: false }, auth: AUTH, controls: { ...CONTROLS, model: 'sonnet', effort: 'high' } },
  { id: SESSION.cartTerminal, worktreeId: WORKTREE.fixCart, kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'working' } },
  { id: SESSION.cartChat, worktreeId: WORKTREE.fixCart, kind: 'chat', label: 'Chat 1', state: { phase: 'working' }, auth: AUTH, controls: CONTROLS },
  { id: SESSION.editsChat, worktreeId: WORKTREE.fixCart, kind: 'chat', label: 'Chat 2', state: { phase: 'working' }, auth: AUTH, controls: CONTROLS },
  { id: SESSION.docsTerminal, worktreeId: WORKTREE.docsNav, kind: 'terminal', label: 'Agent terminal 1', state: { phase: 'ended', exitCode: 0 }, resumable: true },
  { id: SESSION.docsChat, worktreeId: WORKTREE.docsNav, kind: 'chat', label: 'Chat 1', state: { phase: 'ended', exitCode: 0 }, resumable: true },
];

export const SNAPSHOT: AppSnapshot = {
  isPackaged: true,
  firstLaunch: { dataDirsConfirmed: true, dataDirChanges: [] },
  pluginDirs: { pending: null },
  credentialHelpers: { pending: null },
  loginShell: { status: 'read', shell: '/bin/zsh', startupFiles: 'login and interactive', values: { KEEL_DATA_DIR: `${HOME}/.claude` } },
  dataDirs: [
    { name: 'KEEL_DATA_DIR', used: `${HOME}/.claude`, dropped: null },
    { name: 'KEEL_OVERLAY_DIR', used: `${HOME}/git/keel-overlay`, dropped: null },
    { name: 'CLAUDE_CONFIG_DIR', used: null, dropped: null },
  ],
  claudeChoice: { saved: null, atStart: null },
  binaries: [
    { name: 'claude', path: `${HOME}/.local/bin/claude`, searched: [] },
    { name: 'keel', path: `${HOME}/.claude/bin/keel`, searched: [] },
    { name: 'node', path: '/opt/homebrew/bin/node', searched: [] },
  ],
  projects: PROJECTS,
  sessions: SESSIONS,
  sessionCap: 8,
  paneWidths: { sidebar: null, gate: null },
  diffDrawerHeight: null,
  preferences: { ...DEFAULT_PREFERENCES },
  keelSetup: {
    state: 'read',
    checks: [],
    checkedAt: '2026-12-07T10:43:00.000Z',
    missing: false,
    status: 'installed',
    registry: { kind: 'rows', count: 3 },
    update: { kind: 'not_checked' },
    firstRun: false,
    dismissed: true,
    installAvailable: true,
    updateScriptAvailable: true,
  },
  lastSelection: { kind: 'none' },
  collapsedProjects: [],
  archivedWorktrees: [],
};

export const METRICS: AppMetrics = {
  totalMb: 412,
  budgetMb: 1536,
  level: 'normal',
  app: [
    { pid: 4102, label: 'main', mb: 96 },
    { pid: 4117, label: 'renderer', mb: 238 },
    { pid: 4109, label: 'gpu', mb: 78 },
  ],
  agents: {
    kind: 'read',
    mb: 655,
    processes: [
      { pid: 4388, label: 'feat-login · Agent terminal 1', mb: 342 },
      { pid: 4421, label: 'fix-cart-total · Agent terminal 1', mb: 313 },
    ],
  },
};

const DEPS_CHAIN = 'rv-20261206T163040Z-11c0a9';
const CART_CHAIN = 'rv-20261207T094455Z-7be2d1';
const CHECKED_AT = '2026-12-07T10:43:00';

const SHOWCASE_GIT: GitReading = {
  kind: 'read',
  branch: 'docs/readme-refresh',
  upstream: 'origin/docs/readme-refresh',
  ahead: 2,
  behind: 0,
  staged: 1,
  unstaged: 3,
  untracked: 1,
  conflicted: 0,
  commits: [
    { hash: '4c1e9ab', subject: 'README: install steps for a direct download', committedAt: '2026-12-07T10:31:00+09:00' },
    { hash: 'a07d3f2', subject: 'docs: screenshots recaptured at 1440 px', committedAt: '2026-12-07T09:58:00+09:00' },
    { hash: '9be2210', subject: 'README: key features table', committedAt: '2026-12-06T18:12:00+09:00' },
  ],
};

function gated(worktreeId: string, view: Partial<GateView>): GateView {
  return {
    worktreeId,
    git: null,
    checking: false,
    checkedAt: CHECKED_AT,
    check: { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: null, reasons: [] },
    show: { kind: 'read', repo: 'web-app', chain: null, testsRecorded: true },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
    ...view,
  };
}

function ungated(worktreeId: string): GateView {
  return {
    worktreeId,
    git: SHOWCASE_GIT,
    checking: false,
    checkedAt: CHECKED_AT,
    check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] },
    show: { kind: 'not_read' },
    score: null,
    denies: { kind: 'read', rows: [] },
    registryChanges: [],
  };
}

export const GATE: GateSnapshot = {
  gates: [
    gated(WORKTREE.webMain, {}),
    gated(WORKTREE.featLogin, {
      check: { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: LOGIN_CHAIN, reasons: [{ ruleId: 'approval', text: 'missing' }] },
      show: { kind: 'read', repo: 'web-app', chain: { id: LOGIN_CHAIN, repo: 'web-app', verdict: 'PASS', headEvidenceId: 'review-20261207T101712Z-41aa07', approved: false }, testsRecorded: true },
      score: 91,
      denies: { kind: 'read', rows: [{ at: '2026-12-07T10:42:00', ruleId: 'F-force-push', hook: 'git-guard', sessionId: SESSION.loginChat }] },
    }),
    gated(WORKTREE.fixCart, {
      check: { kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: CART_CHAIN, reasons: [{ ruleId: 'review', text: 'NEEDS_FIXES' }] },
      show: { kind: 'read', repo: 'web-app', chain: { id: CART_CHAIN, repo: 'web-app', verdict: 'NEEDS_FIXES', headEvidenceId: 'review-20261207T094455Z-0c9254', approved: false }, testsRecorded: true },
      score: 72,
    }),
    gated(WORKTREE.choreDeps, {
      check: { kind: 'read', ok: true, gated: true, risk: 'standard', rootRunId: DEPS_CHAIN, reasons: [] },
      show: { kind: 'read', repo: 'web-app', chain: { id: DEPS_CHAIN, repo: 'web-app', verdict: 'PASS', headEvidenceId: 'review-20261206T163040Z-56cf48', approved: true }, testsRecorded: true },
      score: 94,
    }),
    gated(WORKTREE.spikeSearch, { check: { kind: 'read', ok: true, gated: true, risk: 'standard', rootRunId: null, reasons: [] } }),
    ungated(WORKTREE.docsMain),
    ungated(WORKTREE.docsNav),
  ],
  queue: [{ chainId: LOGIN_CHAIN, repo: 'web-app', worktreeIds: [WORKTREE.featLogin] }],
  showUnread: [],
};

const LOGIN_CHAT: ChatItem[] = [
  { kind: 'message', id: 'm1', author: 'You', text: 'Add rate limiting to the login endpoint: five attempts per minute per account, then a 429 with Retry-After.' },
  {
    kind: 'message',
    id: 'm2',
    author: 'Claude',
    text: 'I read the handler and the existing middleware. The plan:\n\n1. Add a sliding-window limiter keyed on the account id in `src/auth/rateLimit.ts`.\n2. Call it from `login()` before the password check, so a locked account costs no hash.\n3. Cover the window edge and the `Retry-After` value with tests.',
  },
  { kind: 'tool_call', id: 't1', tool: 'Read', summary: 'src/auth/login.ts', input: 'src/auth/login.ts', status: 'ok', durationMs: 180, output: 'export async function login(request: LoginRequest) { … }' },
  { kind: 'tool_call', id: 't2', tool: 'Bash', summary: 'npm test -- tests/auth', input: 'npm test -- tests/auth', status: 'ok', durationMs: 2140, output: 'ℹ tests 38\nℹ pass 38\nℹ fail 0' },
  { kind: 'blocked', id: 'b1', hook: 'git-guard', ruleId: 'F-force-push', command: 'git push --force origin feat-login' },
  {
    kind: 'message',
    id: 'm3',
    author: 'Claude',
    text: 'keel blocked the force push, so I left the branch as it is. The limiter and its tests are ready; the last step is wiring it into the handler.',
  },
  pendingPermission('p1', 'Edit', {
    file_path: 'src/auth/login.ts',
    old_string: '  if (!account) throw new AuthError();',
    new_string: "  if (!account) throw new AuthError('unknown account');\n  await rateLimit.check(account.id);",
  }),
];

const CARDS_CHAT: ChatItem[] = [
  { kind: 'message', id: 'c1', author: 'You', text: 'Clean up the session store and push the branch when the tests pass.' },
  { kind: 'tool_call', id: 'c2', tool: 'Bash', summary: 'npm test -- tests/session', input: 'npm test -- tests/session', status: 'ok', durationMs: 1840, output: 'ℹ tests 24\nℹ pass 24\nℹ fail 0' },
  { kind: 'tool_call', id: 'c3', tool: 'Bash', summary: 'npm run lint', input: 'npm run lint', status: 'error', durationMs: 1400, output: "src/session/store.ts:41 'ttl' is never reassigned" },
  { kind: 'permission', id: 'c4', tool: 'Bash', target: 'npm run lint -- --fix', detail: null, input: 'npm run lint -- --fix', allowSession: true, resolution: 'allow_once' },
  { kind: 'blocked', id: 'c5', hook: 'git-guard', ruleId: 'F-force-push', command: 'git push --force origin feat-login' },
  pendingPermission('c6', 'Edit', { file_path: 'src/session/store.ts', old_string: '  let ttl = DEFAULT_TTL_MS;', new_string: '  const ttl = DEFAULT_TTL_MS;' }),
  {
    kind: 'question',
    id: 'c7',
    questions: [{ header: 'Session expiry', question: 'Should an expired session be deleted at read time or by a sweep job?', options: ['Delete at read time', 'Sweep job every 5 minutes'] }],
    resolution: null,
  },
];

const CART_TOOL_CALLS: Array<[tool: string, summary: string, status: 'ok' | 'error', durationMs: number]> = [
  ['Grep', 'roundTotal', 'ok', 147],
  ['Bash', 'npm test -- tests/cart', 'error', 221],
  ['Read', 'src/cart/total.ts', 'ok', 66],
  ['Read', 'tests/cart/total.test.ts', 'ok', 58],
  ['Bash', 'git log --oneline -5 -- src/cart', 'ok', 261],
  ['Edit', 'src/cart/total.ts', 'ok', 92],
  ['Bash', 'npm test -- tests/cart', 'ok', 737],
];

const CART_CHAT: ChatItem[] = [
  { kind: 'message', id: 'c1', author: 'You', text: 'The cart total is off by a cent for three items at 0.10. Here is what the checkout shows.', imageCount: 1 },
  ...CART_TOOL_CALLS.map(([tool, summary, status, durationMs], index): ChatItem => ({ kind: 'tool_call', id: `ct${index}`, tool, summary, input: summary, status, durationMs, output: status === 'ok' ? 'ok' : 'not ok 3 - total of three items' })),
  { kind: 'message', id: 'c2', author: 'Claude', text: 'The total summed floats before rounding. It now sums integer cents; the failing test passes.' },
  { kind: 'tool_call', id: 'ct8', tool: 'Bash', summary: 'npm run lint', input: 'npm run lint', status: 'running', durationMs: null, output: null },
];

const TTL_PATH = 'src/auth/sessionTtl.ts';
const RIGHT_TO_LEFT_OVERRIDE = '‮';

const TTL_EDIT = {
  file_path: TTL_PATH,
  old_string: ['export function sessionTtl(role: Role): number {', "  if (role === 'admin') return ADMIN_TTL_MS;", '  const base = DEFAULT_TTL_MS;', '  return base;', '}'].join('\n'),
  new_string: [
    'export function sessionTtl(role: Role): number {',
    `  if (role === 'admin') return ADMIN_TTL_MS; ${RIGHT_TO_LEFT_OVERRIDE}// } if (role === 'guest') {`,
    "  const base = role === 'guest' ? GUEST_TTL_MS : DEFAULT_TTL_MS;",
    '  const jitter = Math.floor(Math.random() * JITTER_MS);',
    '  return base + jitter;',
    '}',
  ].join('\n'),
};

const TTL_TEST_WRITE = {
  file_path: 'tests/auth/sessionTtl.test.ts',
  content: ["import { sessionTtl } from '../../src/auth/sessionTtl.ts';", '', "test('a guest session ends sooner', () => {", "  expect(sessionTtl('guest')).toBeLessThan(sessionTtl('member'));", '});'].join('\n'),
};

function endedToolCall(toolUseId: string, tool: string, input: Record<string, unknown>, durationMs: number, output: string): ChatItem {
  return { ...toolCallItem({ kind: 'tool_use', toolUseId, tool, input }), status: 'ok', durationMs, output };
}

function pendingPermission(id: string, tool: string, input: Record<string, unknown>): ChatItem {
  const edit = fileEditFrom(tool, input);
  return { kind: 'permission', id, tool, target: toolTarget(input), detail: 'Claude wants to edit this file.', input: permissionInputPreview(input), ...(edit !== null && { edit }), allowSession: sessionAllowKey(tool, input) !== null, resolution: null };
}

const EDITS_CHAT: ChatItem[] = [
  { kind: 'message', id: 'e1', author: 'You', text: 'Give guest sessions a shorter lifetime and add a test for it.' },
  endedToolCall('e2', 'Write', TTL_TEST_WRITE, 84, `File created successfully at: ${TTL_TEST_WRITE.file_path}`),
  { kind: 'message', id: 'e3', author: 'Claude', text: 'The test is written. Next, the lifetime itself in `sessionTtl.ts`.' },
  pendingPermission('e4', 'Edit', TTL_EDIT),
];

const DOCS_CHAT: ChatItem[] = [
  { kind: 'message', id: 'h1', author: 'You', text: 'Move the sidebar links into the new nav component.' },
  { kind: 'tool_call', id: 'h-t1', tool: 'Edit', summary: 'src/nav/Nav.tsx', input: 'src/nav/Nav.tsx', status: 'ok', durationMs: null, output: 'Edited src/nav/Nav.tsx' },
  { kind: 'message', id: 'h2', author: 'Claude', text: 'The links now live in `Nav.tsx`. The old sidebar still imports them; removing that import is next.' },
];

const CODEX_REQUEST = { tab: 'Codex 1', message: 'Read src/cart/total.ts and tests/cart/total.test.ts and say which case the rounding fix still misses.' };

const COORDINATING_CHAT: ChatItem[] = [
  { kind: 'message', id: 's1', author: 'You', sentBy: 'Chat 1', text: sentMessageText('Chat 1', 'The rounding fix is in. Ask Codex to look for a case it still misses, then tell me what it says.') },
  { kind: 'message', id: 's2', author: 'Claude', text: 'I will ask Codex 1 to read the total and its tests.' },
  { kind: 'permission', id: 's3', tool: 'mcp__binnacle__send_to_session', target: toolTarget(CODEX_REQUEST), detail: 'claude wants to send this message to Codex 1. binnacle puts one line in front of it saying this chat sent it with your approval.', input: permissionInputPreview(CODEX_REQUEST), allowSession: false, resolution: null },
];

export const CHAT_ITEMS: Readonly<Record<string, ChatItem[]>> = {
  [SESSION.loginChat]: LOGIN_CHAT,
  [SESSION.cardsChat]: CARDS_CHAT,
  [SESSION.cartChat]: CART_CHAT,
  [SESSION.editsChat]: EDITS_CHAT,
  [SESSION.docsChat]: DOCS_CHAT,
  [SESSION.coordinatingChat]: COORDINATING_CHAT,
};

export const DELIVERIES: Readonly<Record<string, SessionDelivery>> = {
  [SESSION.loginChat]: {
    plan: [
      { id: 'todo-0', text: 'Read the login handler', status: 'completed' },
      { id: 'todo-1', text: 'Add the rate limiter with tests', status: 'completed' },
      { id: 'todo-2', text: 'Run the review', status: 'in_progress' },
      { id: 'todo-3', text: 'Fix what the review finds', status: 'pending' },
    ],
    agents: [
      { taskId: 'a1', description: 'Find every caller of login()', agentType: 'Explore', model: 'claude-haiku-5-5', status: 'completed', tokens: 41200, toolUses: 18, durationMs: 74000, lastTool: 'Grep' },
      { taskId: 'a2', description: 'Review the rate limiter diff', agentType: 'general-purpose', model: 'claude-opus-5-5', status: 'running', tokens: 128400, toolUses: 9, durationMs: 152000, lastTool: 'Read' },
    ],
  },
};

const TERMINAL_LINES = [
  '\u001b[1m> Add rate limiting to the login endpoint\u001b[0m',
  '',
  'Reading src/auth/login.ts and src/auth/middleware.ts.',
  '',
  '\u001b[2m● Read(src/auth/login.ts)\u001b[0m',
  '\u001b[2m  ⎿ 84 lines\u001b[0m',
  '\u001b[2m● Write(src/auth/rateLimit.ts)\u001b[0m',
  '\u001b[2m  ⎿ 46 lines\u001b[0m',
  '\u001b[2m● Bash(npm test -- tests/auth)\u001b[0m',
  '\u001b[2m  ⎿ tests 38 · pass 38 · fail 0\u001b[0m',
  '',
  'The limiter keeps a sliding window per account id. Five attempts in',
  'sixty seconds return 429 with a Retry-After header.',
  '',
  'Wiring it into login() next.',
];

export const TERMINAL_OUTPUT: Readonly<Record<string, string>> = {
  [SESSION.loginTerminal]: TERMINAL_LINES.join('\r\n'),
  [SESSION.cartTerminal]: 'Reading tests/cart/total.test.ts.\r\n',
  [SESSION.docsTerminal]: 'Navigation draft written to docs/nav.md.\r\n',
};

const RATE_LIMIT_PATH = 'src/auth/rateLimit.ts';
const LOGIN_PATH = 'src/auth/login.ts';

const READ_DIFF: Extract<DiffSummary, { kind: 'read' }> = {
  kind: 'read',
  base: 'refs/remotes/origin/main',
  files: [
    { path: LOGIN_PATH, change: 'diffed', stage: 'unstaged', added: 4, deleted: 1, binary: false, bodyStamp: '412:1', deletion: false },
    { path: RATE_LIMIT_PATH, change: 'diffed', stage: 'unstaged', added: 46, deleted: 0, binary: false, bodyStamp: '1380:1', deletion: false },
    { path: 'tests/auth/rateLimit.test.ts', change: 'diffed', stage: 'unstaged', added: 58, deleted: 0, binary: false, bodyStamp: '1904:1', deletion: false },
    { path: 'docs/login-flow.png', change: 'diffed', stage: 'unstaged', added: 0, deleted: 0, binary: true, bodyStamp: null, deletion: false },
  ],
  added: 108,
  deleted: 1,
};

export const DIFF_SUMMARY: DiffSummary = READ_DIFF;

const BIG_FILE = { path: 'big.txt', change: 'diffed', stage: 'unstaged', added: 2999, deleted: 2999, binary: false, bodyStamp: '61000:1', deletion: false } as const;

const MODE_FILE = { change: 'diffed', stage: 'unstaged', added: 0, deleted: 0, binary: false, bodyStamp: null, deletion: false } as const;
const MODE_FILES: readonly DiffFile[] = [
  { ...MODE_FILE, path: 'bin/dev', mode: 'symlink' },
  { ...MODE_FILE, path: 'config/current.json', mode: 'was-symlink' },
  { ...MODE_FILE, path: 'scripts/release.sh', mode: 'executable-added' },
  { ...MODE_FILE, path: 'scripts/legacy.sh', mode: 'executable-removed' },
];

export function sceneDiffSummary(focus: SceneFocus): DiffSummary {
  if (focus.modeFiles) return { ...READ_DIFF, files: [...READ_DIFF.files, ...MODE_FILES] };
  if (!focus.bigFileFirst) return READ_DIFF;
  return { ...READ_DIFF, files: [BIG_FILE, ...READ_DIFF.files], added: READ_DIFF.added + BIG_FILE.added, deleted: READ_DIFF.deleted + BIG_FILE.deleted };
}

const LOGIN_PATCH = [
  'diff --git a/src/auth/login.ts b/src/auth/login.ts',
  '--- a/src/auth/login.ts',
  '+++ b/src/auth/login.ts',
  '@@ -12,7 +12,10 @@ export async function login(request: LoginRequest) {',
  '   const account = await findAccount(request.email);',
  '-  if (!account) throw new AuthError();',
  "+  if (!account) throw new AuthError('unknown account');",
  '+  await rateLimit.check(account.id);',
  '+',
  '+  const attempt = await verifyPassword(account, request.password);',
  '   return issueSession(account);',
  ' }',
];

export function fileDiff(path: string): FileDiff {
  const nothingCut = { added: 0, deleted: 0 };
  if (path === LOGIN_PATH) return { kind: 'lines', path, lines: LOGIN_PATCH, totalLines: LOGIN_PATCH.length, limit: null, notShown: nothingCut };
  if (path.endsWith('.png')) return { kind: 'binary', path };
  return { kind: 'lines', path, lines: [`diff --git a/${path} b/${path}`, '@@ -0,0 +1,2 @@', '+export const WINDOW_MS = 60_000;', '+export const MAX_ATTEMPTS = 5;'], totalLines: 4, limit: null, notShown: nothingCut };
}

export const BASES: BaseBranchList = { ok: true, source: 'remote', bases: ['origin/main', 'origin/develop', 'origin/release-2.4'], notListed: 0, preferred: 'origin/main', fetchFailed: null, included: { kind: 'copy', count: 3, paths: ['.env', '.env.local', 'config/local.json'] } };

export const PROGRESS: ProgressList = {
  kind: 'read',
  notes: [
    { at: '2026-12-13T09:12:00.000Z', who: 'You', text: 'Fix the login redirect after the session expires; keep the refresh flow as it is.' },
    { at: '2026-12-13T09:40:00.000Z', who: 'Chat 1', text: 'Redirect fixed in src/auth/session.ts; 14 tests pass. The gateway rejection case is not covered yet.' },
  ],
  file: `${HOME}/Library/Application Support/binnacle/progress/3f2a9c41d07be815.md`,
};

export function sceneBases(focus: SceneFocus): BaseBranchList {
  return BASES.ok && focus.included ? { ...BASES, included: focus.included } : BASES;
}

const CLAUDE_PATHS = [`${HOME}/.local/bin/claude`, '/opt/homebrew/bin/claude', '/usr/local/bin/claude', `${HOME}/.claude/local/claude`];

export function sceneBinaries(focus: SceneFocus): BinaryView[] {
  if (!focus.claudeMissing) return SNAPSHOT.binaries;
  return SNAPSHOT.binaries.map((binary) => (binary.name === 'claude' ? { ...binary, path: null, searched: CLAUDE_PATHS } : binary));
}

export function sceneGate(focus: SceneFocus): GateSnapshot {
  const registryChanges = focus.registryChanges;
  if (registryChanges === undefined) return GATE;
  const sameRepo = new Set(PROJECTS.find((project) => project.worktrees.some((worktree) => worktree.id === focus.worktreeId))?.worktrees.map((worktree) => worktree.id));
  return { ...GATE, gates: GATE.gates.map((view) => (sameRepo.has(view.worktreeId) ? { ...view, registryChanges: [...registryChanges] } : view)) };
}
