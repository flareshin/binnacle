import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { SettingsFinding } from '../shared/ipc.ts';
import { canonicalJson } from './canonicalJson.ts';

export const PLUGIN_DIRS_NAME = 'CLAUDE_CODE_PLUGIN_DIRS';
export const ALLOWED_SETTINGS_ENV_NAMES = [
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_MODEL',
  'CLAUDE_CODE_DISABLE_SHELL_HEAD_START',
  'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE',
  'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH',
  PLUGIN_DIRS_NAME,
  'CLAUDE_CODE_PLUGIN_DIR_WATCH',
  'CLAUDE_CODE_STRICT_INLINE_SHELL_RM_PROMPT',
] as const;
export const CREDENTIAL_HELPER_KEYS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'customHeadersHelper', 'gcpAuthRefresh', 'otelHeadersHelper', 'processWrapper', 'proxyAuthHelper'] as const;
export type CredentialHelperKey = (typeof CREDENTIAL_HELPER_KEYS)[number];
export const SETTINGS_POLL_MS = 250;
const UNREADABLE_TICKS_BEFORE_STOP = 2;

export interface PinnedCredentialHelper {
  file: string;
  key: CredentialHelperKey;
  sha256: string;
}

export interface SettingsPolicy {
  userFiles: readonly string[];
  confirmedPluginDirs: string | null;
  confirmedCredentialHelpers: readonly PinnedCredentialHelper[];
}

export interface PendingCredentialHelper {
  file: string;
  key: CredentialHelperKey;
  value: string;
}

export function isCredentialHelperKey(value: unknown): value is CredentialHelperKey {
  return typeof value === 'string' && (CREDENTIAL_HELPER_KEYS as readonly string[]).includes(value);
}

export function credentialHelperDigest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isAllowedSettingsEnvName(name: string): boolean {
  return (ALLOWED_SETTINGS_ENV_NAMES as readonly string[]).includes(name);
}

export function claudeUserConfigDir(home: string, env: Readonly<Record<string, string | undefined>>): string {
  const configured = env.CLAUDE_CONFIG_DIR;
  return configured !== undefined && path.isAbsolute(configured) ? configured : path.join(home, '.claude');
}

export function projectSettingsFiles(cwd: string): string[] {
  return [path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')];
}

export function settingsSources(userConfigDirs: readonly string[], cwd: string): string[] {
  const files = [...userConfigDirs.map((dir) => path.join(dir, 'settings.json')), ...projectSettingsFiles(cwd)];
  return [...new Set(files)];
}

export type ReadSettingsText = (file: string) => string | null;

export const readSettingsText: ReadSettingsText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
};

export function scanSettings(files: readonly string[], policy: SettingsPolicy, read: ReadSettingsText = readSettingsText): SettingsFinding | null {
  for (const file of files) {
    const finding = scanSettingsFile(file, policy, read);
    if (finding) return finding;
  }
  return null;
}

export function pendingCredentialHelper(userFiles: readonly string[], policy: SettingsPolicy, read: ReadSettingsText = readSettingsText): PendingCredentialHelper | null {
  for (const file of userFiles) {
    const settings = parsedSettings(file, read);
    if (settings.kind !== 'parsed') continue;
    for (const key of CREDENTIAL_HELPER_KEYS) {
      const value = settings.settings[key];
      if (typeof value === 'string' && !isPinnedCredentialHelper(file, key, value, policy)) return { file, key, value };
    }
  }
  return null;
}

export function permissionPromptsDeniedIn(userFiles: readonly string[], read: ReadSettingsText = readSettingsText): string | null {
  for (const file of userFiles) {
    const parsed = parsedSettings(file, read);
    if (parsed.kind !== 'parsed') continue;
    const permissions = parsed.settings.permissions;
    if (isPlainObject(permissions) && permissions.denyInsteadOfPrompting === true) return file;
  }
  return null;
}

export const KEEL_PLUGIN_ID = 'keel@keel';

export function keelPluginEnabled(file: string, read: ReadSettingsText = readSettingsText): boolean {
  const parsed = parsedSettings(file, read);
  if (parsed.kind !== 'parsed') return false;
  const plugins = parsed.settings.enabledPlugins;
  return isPlainObject(plugins) && Object.hasOwn(plugins, KEEL_PLUGIN_ID) && plugins[KEEL_PLUGIN_ID] === true;
}

export function keelPluginDisabledIn(files: readonly string[], read: ReadSettingsText = readSettingsText): string | null {
  for (const file of files) {
    const parsed = parsedSettings(file, read);
    if (parsed.kind !== 'parsed') continue;
    if (!Object.hasOwn(parsed.settings, 'enabledPlugins')) continue;
    const plugins = parsed.settings.enabledPlugins;
    if (!isPlainObject(plugins) || (Object.hasOwn(plugins, KEEL_PLUGIN_ID) && plugins[KEEL_PLUGIN_ID] !== true)) return file;
  }
  return null;
}

const DISABLE_ALL_HOOKS_KEY = 'disableAllHooks';

export function hooksDisabledIn(files: readonly string[], read: ReadSettingsText = readSettingsText): string | null {
  for (const file of files) {
    const parsed = parsedSettings(file, read);
    if (parsed.kind !== 'parsed' || !Object.hasOwn(parsed.settings, DISABLE_ALL_HOOKS_KEY)) continue;
    const value = parsed.settings[DISABLE_ALL_HOOKS_KEY];
    if (value !== false && value !== 'false') return file;
  }
  return null;
}

type ParsedSettings ={ kind: 'absent' } | { kind: 'parsed'; settings: Record<string, unknown> } | { kind: 'unreadable'; detail: string };

function parsedSettings(file: string, read: ReadSettingsText): ParsedSettings {
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    return { kind: 'unreadable', detail: error instanceof Error ? error.message : String(error) };
  }
  if (text === null || text.trim() === '') return { kind: 'absent' };
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    return { kind: 'unreadable', detail: 'not valid JSON' };
  }
  return isPlainObject(settings) ? { kind: 'parsed', settings } : { kind: 'unreadable', detail: 'not a JSON object' };
}

function scanSettingsFile(file: string, policy: SettingsPolicy, read: ReadSettingsText): SettingsFinding | null {
  const parsed = parsedSettings(file, read);
  if (parsed.kind === 'absent') return null;
  if (parsed.kind === 'unreadable') return { kind: 'unreadable', file, detail: parsed.detail };
  const settings = parsed.settings;
  const isUserFile = policy.userFiles.includes(file);

  const helperFinding = credentialHelperFinding(file, settings, isUserFile, policy);
  if (helperFinding) return helperFinding;
  if (!('env' in settings) || settings.env === undefined) return null;
  if (!isPlainObject(settings.env)) return { kind: 'unreadable', file, detail: 'env is not an object' };

  const variable = Object.keys(settings.env).find((name) => !isAllowedSettingsEnvName(name) || (name === PLUGIN_DIRS_NAME && !isUserFile));
  if (variable !== undefined) return { kind: 'forbidden_env', file, variable };
  return pluginDirsFinding(file, settings.env, policy);
}

function credentialHelperFinding(file: string, settings: Record<string, unknown>, isUserFile: boolean, policy: SettingsPolicy): SettingsFinding | null {
  for (const key of CREDENTIAL_HELPER_KEYS) {
    if (!Object.hasOwn(settings, key)) continue;
    if (!isUserFile) return { kind: 'credential_helper_forbidden', file, key };
    const value = settings[key];
    if (typeof value !== 'string') return { kind: 'unreadable', file, detail: `${key} is not a string` };
    if (!isPinnedCredentialHelper(file, key, value, policy)) return { kind: 'credential_helper_unconfirmed', file, key };
  }
  return null;
}

function isPinnedCredentialHelper(file: string, key: CredentialHelperKey, value: string, policy: SettingsPolicy): boolean {
  const digest = credentialHelperDigest(value);
  return policy.confirmedCredentialHelpers.some((pinned) => pinned.file === file && pinned.key === key && pinned.sha256 === digest);
}

function pluginDirsFinding(file: string, env: Record<string, unknown>, policy: SettingsPolicy): SettingsFinding | null {
  if (!Object.hasOwn(env, PLUGIN_DIRS_NAME)) return null;
  const value = env[PLUGIN_DIRS_NAME];
  if (typeof value !== 'string') return { kind: 'unreadable', file, detail: `${PLUGIN_DIRS_NAME} is not a string` };
  return value === policy.confirmedPluginDirs ? null : { kind: 'plugin_dirs_unconfirmed', file, value };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface SettingsWatchOptions {
  intervalMs?: number;
  keelPluginFiles?: readonly string[];
  keelUserSettingsFile?: string | null;
  read?: ReadSettingsText;
  signature?: (file: string) => string;
}

export interface SettingsWatchHandlers {
  finding(finding: SettingsFinding): void;
  permissionsOrHooksChanged(file: string): void;
}

export function watchSettings(
  files: readonly string[],
  policy: () => SettingsPolicy,
  handlers: SettingsWatchHandlers,
  options: SettingsWatchOptions = {},
): () => void {
  const read = options.read ?? readSettingsText;
  const signature = options.signature ?? fileSignature;
  const keelUserFile = options.keelUserSettingsFile ?? null;
  const seen = new Map<string, string>();
  const accessRulesAtLastTick = new Map<string, string>();
  let unreadableTicks = 0;
  let stopped = false;

  const flagAccessRuleChanges = (agentWritableFiles: readonly string[]) => {
    for (const file of agentWritableFiles) {
      const rules = accessRulesOf(file, read);
      if (rules === null) continue;
      const previous = accessRulesAtLastTick.get(file);
      accessRulesAtLastTick.set(file, rules);
      if (previous !== undefined && previous !== rules) handlers.permissionsOrHooksChanged(file);
    }
  };

  const tick = () => {
    if (stopped) return;
    const current = files.map((file) => [file, signature(file)] as const);
    const changed = unreadableTicks > 0 || current.some(([file, sig]) => seen.get(file) !== sig);
    if (!changed) return;
    for (const [file, sig] of current) seen.set(file, sig);

    const currentPolicy = policy();
    const keelUser = keelUserFile === null ? 'on' : keelUserState(keelUserFile, read);
    const finding =
      scanSettings(files, currentPolicy, read) ??
      keelPluginFinding(options.keelPluginFiles ?? [], read) ??
      hooksDisabledFinding(keelUserFile === null ? [] : [keelUserFile, ...(options.keelPluginFiles ?? [])], read) ??
      (keelUser === 'on' || keelUserFile === null ? null : { kind: 'keel_plugin_disabled', file: keelUserFile });
    if (finding === null) {
      unreadableTicks = 0;
      flagAccessRuleChanges(files.filter((file) => !currentPolicy.userFiles.includes(file)));
      return;
    }
    const mayBeMidWrite = finding.kind === 'unreadable' || (finding.kind === 'keel_plugin_disabled' && finding.file === keelUserFile && keelUser === 'blank');
    if (mayBeMidWrite && ++unreadableTicks < UNREADABLE_TICKS_BEFORE_STOP) return;
    dispose();
    handlers.finding(finding);
  };

  const timer = setInterval(tick, options.intervalMs ?? SETTINGS_POLL_MS);
  const dispose = () => {
    stopped = true;
    clearInterval(timer);
  };
  tick();
  return dispose;
}

function keelUserState(file: string, read: ReadSettingsText): 'on' | 'off' | 'blank' {
  let text: string | null;
  try {
    text = read(file);
  } catch {
    return 'blank';
  }
  if (text === null || text.trim() === '') return 'blank';
  return keelPluginEnabled(file, () => text) ? 'on' : 'off';
}

function keelPluginFinding(files: readonly string[], read: ReadSettingsText): SettingsFinding | null {
  const file = keelPluginDisabledIn(files, read);
  return file === null ? null : { kind: 'keel_plugin_disabled', file };
}

function hooksDisabledFinding(files: readonly string[], read: ReadSettingsText): SettingsFinding | null {
  const file = hooksDisabledIn(files, read);
  return file === null ? null : { kind: 'hooks_disabled', file };
}

function accessRulesOf(file: string, read: ReadSettingsText): string | null {
  try {
    const text = read(file);
    const settings: unknown = text === null || text.trim() === '' ? {} : JSON.parse(text);
    if (!isPlainObject(settings)) return null;
    return canonicalJson({ permissions: settings.permissions ?? null, hooks: settings.hooks ?? null });
  } catch {
    return null;
  }
}

function fileSignature(file: string): string {
  try {
    const stat = statSync(file);
    return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : 'error';
  }
}
