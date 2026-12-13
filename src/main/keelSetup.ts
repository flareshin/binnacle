import { execFile } from 'node:child_process';
import path from 'node:path';
import type { KeelAbsenceCause } from '../shared/ipc.ts';
import {
  isKeelMissing,
  KEEL_MISSING_CHECK_IDS,
  KEEL_UPDATE_COMMAND,
  type KeelCheckView,
  type KeelInstallResult,
  type KeelRegistryView,
  type KeelSetupView,
  type KeelStatus,
  type KeelUpdateResult,
  type KeelUpdateView,
} from '../shared/keelSetup.ts';
import { binaryCandidates } from './binaries.ts';
import type { GatedRegistry } from './gatedRegistry.ts';
import { claudeUserConfigDir, isPlainObject } from './settingsEnv.ts';
import type { SpawnEnv } from './spawnEnv.ts';

export const KEEL_CHECKOUT = 'git/keel';
export const JQ_CANDIDATES = ['/opt/homebrew/bin/jq', '/usr/local/bin/jq', '/usr/bin/jq'] as const;
export const MIN_NODE_MAJOR = 24;
export const OPEN_BINARY = '/usr/bin/open';
export const INSTALL_SCRIPT_NAME = 'keel-install.command';
export const UPDATE_SCRIPT_NAME = 'keel-update.command';
const SETUP_COMMAND_TIMEOUT_MS = 30_000;
const SETUP_COMMAND_MAX_OUTPUT_BYTES = 1024 * 1024;
const LINK_REPORT_MAX_LINES = 6;
const LINK_REPORT_MAX_LINE_CHARS = 300;
const LINK_REPORT_UNSHOWN_CHARS = /[\p{C}\p{Zl}\p{Zp}]/gu;

export const KEEL_SETUP_COMMANDS = {
  linkCheck: ['<home>/git/keel/bin/link', '--check'],
  nodeVersion: ['<pinned node>', '--version'],
  openTerminal: [OPEN_BINARY, '-a', 'Terminal', `<bundled ${INSTALL_SCRIPT_NAME} or ${UPDATE_SCRIPT_NAME}>`],
} as const;

export const LINK_CHECK_EXIT_MEANINGS: Readonly<Record<number, string>> = { 0: 'no drift', 1: 'drift', 2: 'usage error', 3: 'refused', 70: 'internal error' };
const LINK_DRIFT_EXIT = 1;

export function keelCheckoutDir(home: string): string {
  return path.join(home, KEEL_CHECKOUT);
}

export function linkCheckArgv(home: string): string[] {
  return [path.join(keelCheckoutDir(home), 'bin', 'link'), '--check'];
}

export function nodeVersionArgv(nodePath: string): string[] {
  return [nodePath, '--version'];
}

export function openTerminalArgv(scriptPath: string): string[] {
  return [OPEN_BINARY, '-a', 'Terminal', scriptPath];
}

export interface CommandRun {
  exitCode: number | null;
  stdout: string;
  failure?: string;
}

export type CommandRunner = (file: string, args: readonly string[], env: SpawnEnv) => Promise<CommandRun>;

export const execSetupCommand: CommandRunner = (file, args, env) =>
  new Promise((resolve) => {
    execFile(file, [...args], { env: { ...env }, timeout: SETUP_COMMAND_TIMEOUT_MS, maxBuffer: SETUP_COMMAND_MAX_OUTPUT_BYTES }, (error, stdout) => {
      const out = String(stdout);
      if (!error) return resolve({ exitCode: 0, stdout: out });
      if (typeof error.code === 'number') return resolve({ exitCode: error.code, stdout: out });
      resolve({ exitCode: null, stdout: out, failure: error.killed ? 'timed out' : String(error.code ?? error.message) });
    });
  });

export interface KeelProbeDeps {
  home: string;
  env: SpawnEnv;
  nodePath: string | null;
  isExecutable: (file: string) => Promise<boolean>;
  pathExists: (file: string) => boolean;
  pluginEnabled: (settingsFile: string) => boolean;
  run: CommandRunner;
}

export interface KeelDetection {
  checks: KeelCheckView[];
  missing: boolean;
  status: KeelStatus;
  cliPath: string | null;
}

export interface KeelAbsence {
  cause: KeelAbsenceCause;
  detail: string;
}

export async function detectKeel(deps: KeelProbeDeps): Promise<KeelDetection> {
  const checkout = keelCheckoutDir(deps.home);
  const settingsFile = path.join(claudeUserConfigDir(deps.home, deps.env), 'settings.json');
  const [cliPath, link, node, jqPath] = await Promise.all([
    firstExecutable(binaryCandidates(deps.home).keel, deps.isExecutable),
    linkCheck(deps),
    nodeCheck(deps),
    firstExecutable(JQ_CANDIDATES, deps.isExecutable),
  ]);
  const checkoutFound = deps.pathExists(path.join(checkout, '.git'));
  const pluginOn = deps.pluginEnabled(settingsFile);
  const checks: KeelCheckView[] = [
    { id: 'checkout', label: 'keel checkout at ~/git/keel', ok: checkoutFound, detail: checkoutFound ? checkout : `not found at ${checkout}` },
    { id: 'cli', label: 'keel CLI', ok: cliPath !== null, detail: cliPath ?? `not found in ${binaryCandidates(deps.home).keel.join(', ')}` },
    { id: 'plugin', label: 'plugin keel@keel enabled', ok: pluginOn, detail: pluginOn ? `enabled in ${settingsFile}` : `not enabled in ${settingsFile}` },
    { id: 'link', label: 'bin/link --check', ok: link.ok, detail: link.detail, ...(link.reported ? { reported: link.reported } : {}) },
    { id: 'node', label: `node ${MIN_NODE_MAJOR} or newer`, ok: node.ok, detail: node.detail },
    { id: 'jq', label: 'jq', ok: jqPath !== null, detail: jqPath ?? `not found in ${JQ_CANDIDATES.join(', ')}` },
  ];
  return { checks, missing: isKeelMissing(checks), status: keelStatus(checks, link.exitCode), cliPath };
}

function keelStatus(checks: readonly KeelCheckView[], linkExit: number | null): KeelStatus {
  if (!isKeelMissing(checks)) return 'installed';
  const failed = checks.filter((check) => KEEL_MISSING_CHECK_IDS.includes(check.id) && !check.ok).map((check) => check.id);
  return failed.length === 1 && failed[0] === 'link' && linkExit === LINK_DRIFT_EXIT ? 'link_drift' : 'not_installed';
}

export async function firstExecutable(candidates: readonly string[], isExecutable: (file: string) => Promise<boolean>): Promise<string | null> {
  for (const candidate of candidates) if (await isExecutable(candidate)) return candidate;
  return null;
}

async function linkCheck(deps: KeelProbeDeps): Promise<{ ok: boolean; detail: string; exitCode: number | null; reported?: string[] }> {
  const [file, ...args] = linkCheckArgv(deps.home) as [string, ...string[]];
  if (!(await deps.isExecutable(file))) return { ok: false, detail: `not run: ${file} not found`, exitCode: null };
  const run = await deps.run(file, args, deps.env);
  if (run.exitCode === null) return { ok: false, detail: `did not finish: ${run.failure ?? 'unknown failure'}`, exitCode: null };
  const meaning = LINK_CHECK_EXIT_MEANINGS[run.exitCode] ?? 'unexpected';
  const reported = run.exitCode === LINK_DRIFT_EXIT ? { reported: linkReportedLines(run.stdout) } : {};
  return { ok: run.exitCode === 0, detail: `exit ${run.exitCode} (${meaning})`, exitCode: run.exitCode, ...reported };
}

function linkReportedLines(stdout: string): string[] {
  const report = jsonObject(stdout);
  const lines = [
    ...objectsIn(report?.['problems']).flatMap((problem) => reportedLine('', [problem['kind'], problem['path'], problem['detail']])),
    ...objectsIn(report?.['actions']).flatMap((action) => reportedLine('pending ', [action['op'], action['path']])),
  ];
  if (lines.length <= LINK_REPORT_MAX_LINES) return lines;
  return [...lines.slice(0, LINK_REPORT_MAX_LINES), `and ${lines.length - LINK_REPORT_MAX_LINES} more`];
}

function reportedLine(prefix: string, parts: unknown[]): string[] {
  if (!parts.every((part) => typeof part === 'string')) return [];
  const chars = [...(prefix + parts.join(': ')).replace(LINK_REPORT_UNSHOWN_CHARS, ' ')];
  return [chars.length > LINK_REPORT_MAX_LINE_CHARS ? `${chars.slice(0, LINK_REPORT_MAX_LINE_CHARS - 1).join('')}…` : chars.join('')];
}

function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function objectsIn(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isPlainObject) : [];
}

async function nodeCheck(deps: KeelProbeDeps): Promise<{ ok: boolean; detail: string }> {
  if (deps.nodePath === null) return { ok: false, detail: 'node not found' };
  const [file, ...args] = nodeVersionArgv(deps.nodePath) as [string, ...string[]];
  const run = await deps.run(file, args, deps.env);
  const version = run.stdout.trim();
  const major = /^v(\d+)\./.exec(version)?.[1];
  if (run.exitCode !== 0 || major === undefined) return { ok: false, detail: `node --version failed: ${run.failure ?? `exit ${String(run.exitCode)}`}` };
  return Number(major) >= MIN_NODE_MAJOR ? { ok: true, detail: version } : { ok: false, detail: `${version} (needs ${MIN_NODE_MAJOR} or newer)` };
}

export interface KeelSetupDeps {
  isPackaged: boolean;
  now: () => Date;
  probe: () => Promise<KeelDetection>;
  projectDisablesKeel: (cwd: string) => string | null;
  hooksDisabled: (cwd: string) => string | null;
  readRegistry: () => GatedRegistry;
  installScript: () => string | null;
  updateScript: () => string | null;
  readUpdate: () => Promise<KeelUpdateResult>;
  onUpdateRead: (update: KeelUpdateResult, updateButtonUsable: boolean) => void;
  openTerminal: (argv: readonly string[]) => Promise<CommandRun>;
  copyCommands: () => void;
  seen: () => boolean;
  markSeen: () => void;
  log: (event: string, fields: Record<string, unknown>) => void;
  notifyChanged: () => void;
}

export class KeelSetup {
  readonly #deps: KeelSetupDeps;
  #last: { detection: KeelDetection; checkedAt: string } | null = null;
  #registry: KeelRegistryView = { kind: 'none' };
  #update: KeelUpdateView = { kind: 'not_checked' };
  #updateChecksStarted = 0;
  #dismissed = false;

  constructor(deps: KeelSetupDeps) {
    this.#deps = deps;
  }

  async check(): Promise<KeelDetection> {
    const detection = await this.#deps.probe();
    this.#last = { detection, checkedAt: this.#deps.now().toISOString() };
    this.#registry = registryView(this.#deps.readRegistry());
    if (!detection.missing && detection.checks.every((check) => check.ok)) this.#deps.markSeen();
    this.#deps.log('keel.setup', {
      missing: detection.missing,
      status: detection.status,
      checks: Object.fromEntries(detection.checks.map((check) => [check.id, check.ok])),
      node: detection.checks.find((check) => check.id === 'node')?.detail ?? null,
      link: detection.checks.find((check) => check.id === 'link')?.detail ?? null,
      registry: this.#registry.kind,
    });
    this.#deps.notifyChanged();
    return detection;
  }

  async checkUpdate(): Promise<void> {
    const checkNumber = ++this.#updateChecksStarted;
    const checkoutFound = this.#last?.detection.checks.find((check) => check.id === 'checkout')?.ok === true;
    this.#update = checkoutFound ? { kind: 'checking' } : { kind: 'not_checked' };
    this.#deps.notifyChanged();
    if (!checkoutFound) return;

    const update = await this.#deps
      .readUpdate()
      .catch((error: unknown): KeelUpdateResult => ({ kind: 'unknown', detail: `the check itself failed: ${error instanceof Error ? error.message : String(error)}` }));
    const supersededByNewerCheck = checkNumber !== this.#updateChecksStarted;
    this.#deps.log('keel.update_check', { ...update, superseded: supersededByNewerCheck });
    if (supersededByNewerCheck) return;
    this.#update = update;
    this.#deps.notifyChanged();
    this.#deps.onUpdateRead(update, this.#updateScriptAvailable());
  }

  async absence(cwd: string): Promise<KeelAbsence | null> {
    const detection = await this.check();
    if (detection.status === 'link_drift') return { cause: 'link_drift', detail: detectionDetail(detection, 'link') };
    if (detection.status === 'not_installed') return { cause: 'not_installed', detail: missingLabels(detection) };
    const hooksOffFile = this.#deps.hooksDisabled(cwd);
    if (hooksOffFile !== null) {
      this.#deps.log('keel.hooks_disabled', { cwd, file: hooksOffFile });
      return { cause: 'hooks_disabled', detail: hooksOffFile };
    }
    const file = this.#deps.projectDisablesKeel(cwd);
    if (file === null) return null;
    this.#deps.log('keel.project_disabled', { cwd, file });
    return { cause: 'project_disabled', detail: file };
  }

  registry(): GatedRegistry {
    return this.#deps.readRegistry();
  }

  view(): KeelSetupView {
    if (this.#last === null) return { state: 'checking' };
    return {
      state: 'read',
      checks: this.#last.detection.checks,
      checkedAt: this.#last.checkedAt,
      missing: this.#last.detection.missing,
      status: this.#last.detection.status,
      registry: this.#registry,
      update: this.#update,
      firstRun: !this.#deps.seen(),
      dismissed: this.#dismissed,
      installAvailable: this.#deps.isPackaged && this.#deps.installScript() !== null,
      updateScriptAvailable: this.#updateScriptAvailable(),
    };
  }

  #updateScriptAvailable(): boolean {
    return this.#deps.isPackaged && this.#deps.updateScript() !== null;
  }

  dismiss(): void {
    this.#dismissed = true;
    this.#deps.markSeen();
    this.#deps.log('keel.setup_dismissed', { missing: this.#last?.detection.missing ?? null });
    this.#deps.notifyChanged();
  }

  copyCommands(): boolean {
    this.#deps.copyCommands();
    this.#deps.log('keel.commands_copied', {});
    return true;
  }

  install(): Promise<KeelInstallResult> {
    return this.#openBundledScript('install', this.#deps.installScript(), 'Install runs only from the packaged app. Use Copy commands and run them in Terminal.');
  }

  update(): Promise<KeelInstallResult> {
    return this.#openBundledScript('update', this.#deps.updateScript(), `Update runs only from the packaged app. Run ${KEEL_UPDATE_COMMAND} in Terminal.`);
  }

  async #openBundledScript(action: 'install' | 'update', script: string | null, devBuildError: string): Promise<KeelInstallResult> {
    if (!this.#deps.isPackaged) {
      this.#deps.log(`keel.${action}_refused`, { reason: 'dev_build' });
      return { ok: false, error: devBuildError };
    }
    if (script === null) {
      this.#deps.log(`keel.${action}_refused`, { reason: 'script_missing' });
      return { ok: false, error: `The ${action} script is missing from the app bundle.` };
    }
    const run = await this.#deps.openTerminal(openTerminalArgv(script));
    this.#deps.log(`keel.${action}_opened`, { script, exitCode: run.exitCode, failure: run.failure ?? null });
    return run.exitCode === 0 ? { ok: true } : { ok: false, error: `Terminal could not be opened (${run.failure ?? `exit ${String(run.exitCode)}`})` };
  }
}

function detectionDetail(detection: KeelDetection, id: KeelCheckView['id']): string {
  return detection.checks.find((check) => check.id === id)?.detail ?? '';
}

function missingLabels(detection: KeelDetection): string {
  return detection.checks
    .filter((check) => KEEL_MISSING_CHECK_IDS.includes(check.id) && !check.ok)
    .map((check) => check.label)
    .join(', ');
}

function registryView(registry: GatedRegistry): KeelRegistryView {
  if (registry.kind === 'rows') return { kind: 'rows', count: registry.keys.length };
  return registry;
}
