import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { keelCheckoutDir, LINK_CHECK_EXIT_MEANINGS, type CommandRunner } from '../keelSetup.ts';
import { isPlainObject } from '../settingsEnv.ts';
import type { SpawnEnv } from '../spawnEnv.ts';
import type { Params } from './appServerClient.ts';

export const CODEX_HOOK_INSTALL_COMMAND = '~/git/keel/codex/bin/link --write';
export const HOOK_NOT_REGISTERED_TEXT = "Stopped: Codex does not list keel's hook as binnacle found it when this tab started. Check it with `~/git/keel/codex/bin/link --check` and open a new Codex Chat.";
export const HOOK_FAILED_TEXT = "Stopped: keel's Codex hook failed, and Codex goes on without a hook that fails.";
const HOOK_EVENT = 'preToolUse';
const HOOK_RUN_PREFIX = 'pre-tool-use';
const GUARDED_TOOLS = ['Bash', 'apply_patch'] as const;
const GUARD_SCRIPTS = ['codex/hooks/pre-tool-use.ts', 'hooks/git-guard/git-guard.ts', 'hooks/ship-gate/ship-gate.ts'] as const;
const GUARD_NAME = 'keel Codex guard';
const DENY_TEXT = /^(?:keel Codex guard: )?\[([^\]\n]+)\] ([\w-]+): /;

export function unexpectedHookText(file: string): string {
  return `Stopped: Codex ran a hook from ${file}, which binnacle had switched off.`;
}

export function configChangedText(file: string): string {
  return `Stopped: ${file} changed while Codex was answering.`;
}

export interface CodexGuard {
  hooksFile: string;
  hooksText: string;
  scripts: readonly string[];
}

export type GuardReading = { ok: true; guard: CodexGuard } | { ok: false; detail: string };

export interface GuardDeps {
  home: string;
  env: SpawnEnv;
  isExecutable: (file: string) => Promise<boolean>;
  run: CommandRunner;
}

export async function readGuard({ home, env, isExecutable, run }: GuardDeps): Promise<GuardReading> {
  const hooksFile = path.join(home, '.codex', 'hooks.json');
  const before = textOf(hooksFile);
  if (before === null) return { ok: false, detail: `not installed; run ${CODEX_HOOK_INSTALL_COMMAND}` };
  const checkout = keelCheckoutDir(home);
  const link = path.join(checkout, 'codex', 'bin', 'link');
  if (!(await isExecutable(link))) return { ok: false, detail: `${link} not found` };
  const check = await run(link, ['--check'], env);
  if (check.exitCode !== 0) return { ok: false, detail: `codex/bin/link --check: ${check.exitCode === null ? (check.failure ?? 'did not finish') : `exit ${check.exitCode}, ${LINK_CHECK_EXIT_MEANINGS[check.exitCode] ?? 'unexpected'}`}` };
  return textOf(hooksFile) === before ? { ok: true, guard: { hooksFile, hooksText: before, scripts: GUARD_SCRIPTS.map((script) => path.join(checkout, script)) } } : { ok: false, detail: `${hooksFile} changed during the check` };
}

export type HookState = Record<string, { enabled: boolean; trusted_hash?: string }>;

export function onlyKeelHooks(guard: CodexGuard, listed: Params): HookState | null {
  const hooks = hooksIn(listed);
  if (hooks === null || textOf(guard.hooksFile) !== guard.hooksText) return null;
  const state: HookState = {};
  let guardsTools = false;
  for (const hook of hooks) {
    const { key, currentHash, enabled, eventName, handlerType, matcher } = hook;
    if (typeof key !== 'string' || hook.isManaged === true) return null;
    if (!isSameFile(hook.sourcePath, guard.hooksFile)) {
      state[key] = { enabled: false };
      continue;
    }
    if (typeof currentHash !== 'string' || enabled !== true || eventName !== HOOK_EVENT || handlerType !== 'command' || hook.async === true) return null;
    state[key] = { enabled: true, trusted_hash: currentHash };
    const tools = typeof matcher === 'string' ? matcher.split('|') : [];
    guardsTools ||= GUARDED_TOOLS.every((tool) => tools.includes(tool));
  }
  return guardsTools ? state : null;
}

export type HookRun = { kind: 'unexpected'; file: string } | { kind: 'running' } | { kind: 'passed'; callId: string } | { kind: 'blocked'; id: string; hook: string; ruleId: string; reason: string } | { kind: 'failed' };

export function hookRunFrom(guard: CodexGuard | null, params: Params): HookRun {
  const run = isPlainObject(params.run) ? params.run : {};
  const { id, sourcePath, eventName, displayOrder, status } = run;
  if (guard === null || eventName !== HOOK_EVENT || !isSameFile(sourcePath, guard.hooksFile)) return { kind: 'unexpected', file: String(sourcePath) };
  if (status === 'running') return { kind: 'running' };
  if (typeof id !== 'string') return { kind: 'failed' };
  if (status === 'blocked') return { kind: 'blocked', id, ...denialIn(run.entries) };
  if (status !== 'completed') return { kind: 'failed' };
  const prefix = `${HOOK_RUN_PREFIX}:${String(displayOrder)}:${String(sourcePath)}:`;
  return { kind: 'passed', callId: id.startsWith(prefix) ? id.slice(prefix.length) : '' };
}

function denialIn(entries: unknown): { hook: string; ruleId: string; reason: string } {
  const reason = (Array.isArray(entries) ? entries : []).flatMap((entry: unknown) => (isPlainObject(entry) && typeof entry.text === 'string' ? [entry.text] : [])).join('\n');
  const [, ruleId = 'blocked', hook = GUARD_NAME] = DENY_TEXT.exec(reason) ?? [];
  return { hook, ruleId, reason };
}

export class PinnedFiles {
  readonly #texts: ReadonlyMap<string, string | null>;

  constructor(files: readonly string[]) {
    this.#texts = new Map(files.map((file) => [file, textOf(file)]));
  }

  changed(): string | null {
    return [...this.#texts].find(([file, text]) => textOf(file) !== text)?.[0] ?? null;
  }
}

export function watchedFiles(guard: CodexGuard, cwd: string): string[] {
  const names = ['hooks.json', 'config.toml'];
  const configs = [path.dirname(guard.hooksFile), path.join(cwd, '.codex')].flatMap((folder) => names.map((name) => path.join(folder, name)));
  return [...configs, ...guard.scripts];
}

function hooksIn(listed: Params): Params[] | null {
  const entry: unknown = Array.isArray(listed.data) && listed.data.length === 1 ? listed.data[0] : null;
  return isPlainObject(entry) && Array.isArray(entry.hooks) && entry.hooks.every(isPlainObject) ? entry.hooks : null;
}

function isSameFile(one: unknown, other: string): boolean {
  if (typeof one !== 'string') return false;
  try {
    return one === other || realpathSync(one) === realpathSync(other);
  } catch {
    return false;
  }
}

function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR') ? null : `unreadable: ${String(error)}`;
  }
}
