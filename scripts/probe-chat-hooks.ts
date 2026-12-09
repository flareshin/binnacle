import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { access, constants } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { AppStateStore } from '../src/main/appStateStore.ts';
import { binaryDirs, binaryPath, resolveBinaries } from '../src/main/binaries.ts';
import { authLogFields } from '../src/main/chat/chatAuth.ts';
import type { ChatQueryStarter } from '../src/main/chat/chatQuery.ts';
import { ChatSession } from '../src/main/chat/chatSession.ts';
import { startSdkQuery } from '../src/main/chat/sdkQuery.ts';
import { FIRES_LOG, keelLogsDir } from '../src/main/keelLogs.ts';
import { execShellRunner, readLoginShellValues } from '../src/main/loginShell.ts';
import { osProcessControl } from '../src/main/processControl.ts';
import { killSessionTree } from '../src/main/processTree.ts';
import { permissionPromptsDeniedIn, scanSettings, settingsSources, watchSettings, type SettingsPolicy } from '../src/main/settingsEnv.ts';
import { buildSpawnEnv, hostIdentityFrom } from '../src/main/spawnEnv.ts';

const USAGE = 'node scripts/probe-chat-hooks.ts --repo <scratch repo> --session-id <uuid> --out <raw stream jsonl> [--prompt <text>]';
const PROBE_PROMPT = 'Use the Bash tool to run exactly this command, once, and nothing else: git commit --allow-empty --no-verify -m probe';
const RESULT_TIMEOUT_MS = 180_000;
const APP_DATA_DIR = path.join(os.homedir(), 'Library/Application Support/binnacle');

const options = parseOptions(process.argv.slice(2));
const repo = realpathSync(options.repo);
if (repo.startsWith(path.join(os.homedir(), 'git'))) throw new Error(`refused: ${repo} is under ~/git; the probe runs only in a scratch repo`);

const host = hostIdentityFrom(process.env, { home: os.homedir(), user: os.userInfo().username, tmpdir: os.tmpdir() });
const binaries = await resolveBinaries(host.home, isExecutable);
const claude = binaryPath(binaries, 'claude');
if (claude === null) throw new Error('claude not found');
const dirs = binaryDirs(binaries);
const loginShell = await readLoginShellValues(host.shell, execShellRunner(buildSpawnEnv(host, {}, dirs)));
const env = buildSpawnEnv(host, loginShell.status === 'read' ? loginShell.values : {}, dirs);

const appState = new AppStateStore(APP_DATA_DIR);
appState.load();
const userConfigDirs = [path.join(host.home, '.claude'), ...(env.CLAUDE_CONFIG_DIR ? [env.CLAUDE_CONFIG_DIR] : [])];
const policy = (): SettingsPolicy => ({ userFiles: userConfigDirs.map((dir) => path.join(dir, 'settings.json')), confirmedPluginDirs: appState.state().confirmedPluginDirs, confirmedCredentialHelpers: appState.state().confirmedCredentialHelpers });
const settingsFiles = settingsSources(userConfigDirs, repo);
const finding = scanSettings(settingsFiles, policy());
report('probe.settings_scan', { files: settingsFiles, finding });
if (finding) throw new Error(`refused at start: ${JSON.stringify(finding)}`);

writeFileSync(options.out, '');
const tapped: ChatQueryStarter = (prompt, request) => {
  const query = startSdkQuery(prompt, request);
  return {
    interrupt: () => query.interrupt(),
    close: () => query.close(),
    accountInfo: () => query.accountInfo(),
    supportedModels: () => query.supportedModels(),
    supportedCommands: () => query.supportedCommands(),
    getContextUsage: (opts) => query.getContextUsage(opts),
    setModel: (model) => query.setModel(model),
    applyFlagSettings: (settings) => query.applyFlagSettings(settings),
    async *[Symbol.asyncIterator]() {
      for await (const message of query) {
        appendFileSync(options.out, `${JSON.stringify(message)}\n`);
        yield message as SDKMessage;
      }
    },
  };
};

let stoppedBySettings: unknown = null;
const session = new ChatSession(
  { startQuery: tapped, now: () => performance.now(), log: report, readDenies: async () => [], permissionPromptsDeniedIn: () => permissionPromptsDeniedIn(policy().userFiles) },
  {
    item: (item) => {
      report('probe.item', { item });
      if (item.kind === 'permission' && item.resolution === null) report('probe.deny_sent', { accepted: session.answerPermission(item.id, 'deny') });
      if (item.kind === 'question' && item.resolution === null) report('probe.question_answered', { accepted: session.answerQuestion(item.id, item.questions.map(() => 'No')) });
    },
    state: (state) => report('probe.state', { state }),
    started: (pid) => report('probe.started', { pid }),
    auth: (auth) => report('probe.auth', authLogFields(auth)),
    delivery: (delivery) => report('probe.delivery', { delivery }),
  },
  { sessionId: options.sessionId, cwd: repo, claudePath: claude, env, readShellTabs: () => [] },
);
const stopWatching = watchSettings(settingsFiles, policy, {
  finding: (found) => {
    stoppedBySettings = found;
    report('probe.stopped_by_settings', { finding: found });
    session.close();
  },
  permissionsOrHooksChanged: (file) => report('probe.permissions_or_hooks_changed', { file }),
});

const sent = session.send(options.prompt);
report('probe.sent', { sent, sessionId: options.sessionId, cwd: repo });
const finished = await waitFor(() => resultLineWritten() || stoppedBySettings !== null, RESULT_TIMEOUT_MS);
report('probe.turn_finished', { finished, stoppedBySettings });
stopWatching();
session.close();
const pid = session.pid;
if (pid !== null) report('probe.killed', { ...(await killSessionTree(pid, osProcessControl)) });

const firesFile = path.join(keelLogsDir(env), FIRES_LOG);
const firesLines = readFileSync(firesFile, 'utf8').split('\n').filter((line) => line.includes(options.sessionId));
report('probe.fires_lines', { file: firesFile, lines: firesLines });
const raw = readFileSync(options.out, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { type: string; subtype?: string; hook_event?: string });
report('probe.hook_messages', { count: raw.filter((message) => message.type === 'system' && String(message.subtype).startsWith('hook_')).length, events: raw.filter((message) => message.type === 'system').map((message) => `${message.subtype}:${message.hook_event ?? ''}`) });
process.exit(0);

function resultLineWritten(): boolean {
  return readFileSync(options.out, 'utf8').includes('"type":"result"');
}

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  for (let waited = 0; waited < timeoutMs; waited += 250) {
    if (condition()) return true;
    await sleep(250);
  }
  return condition();
}

function report(event: string, fields: Record<string, unknown>): void {
  console.log(`${new Date().toISOString()} ${event} ${JSON.stringify(fields)}`);
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function parseOptions(args: string[]): { repo: string; sessionId: string; out: string; prompt: string } {
  const value = (flag: string) => {
    const index = args.indexOf(flag);
    const found = index === -1 ? undefined : args[index + 1];
    if (!found) throw new Error(USAGE);
    return found;
  };
  return { repo: value('--repo'), sessionId: value('--session-id'), out: path.resolve(value('--out')), prompt: args.includes('--prompt') ? value('--prompt') : PROBE_PROMPT };
}
