import { execFile, spawn, type ExecFileException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../log.ts';
import { installPlace, removeUpdateLeftovers, type RunTool } from './bundle.ts';
import { DEFAULT_FETCH_RULES, type FetchUrl } from './download.ts';
import { HELPER_SHELL, installHelperArgs, type InstallFailureReason } from './installHelper.ts';
import { tidyDownloadDir } from './keptDownload.ts';
import type { UpdateOverrides } from './releaseKeys.ts';
import type { InstallPaths, UpdaterDeps } from './updater.ts';

export const APP_BUNDLE_ID = 'io.github.flareshin.binnacle';
export const UPDATE_DOWNLOAD_DIR = 'updates';
const TOOL_ENV = { PATH: '/usr/bin:/bin' };
const TOOL_FAILED_EXIT = 127;
const NOT_RESTORED: InstallFailureReason = 'not_restored';

export interface WebResponse {
  status: number;
  url: string;
  body: ReadableStream<Uint8Array> | null;
}

export type NetFetch = (url: string, signal?: AbortSignal) => Promise<WebResponse>;

export interface UpdaterHost {
  isPackaged: boolean;
  execPath: string;
  userData: string;
  version: string;
  arch: string;
  netFetch: NetFetch;
  overrides: UpdateOverrides;
}

export function updaterDeps(host: UpdaterHost, wiring: Pick<UpdaterDeps, 'onChange' | 'log'>): UpdaterDeps {
  return {
    releaseKeys: host.overrides.releaseKeys,
    feedBase: host.overrides.feedBase,
    fetchRules: { ...DEFAULT_FETCH_RULES, allowLoopbackHttp: host.overrides.allowLoopbackHttp },
    running: { bundleId: APP_BUNDLE_ID, version: host.version, arch: host.arch },
    place: updatePlace(host.isPackaged, host.execPath, canWrite),
    downloadDir: path.join(host.userData, UPDATE_DOWNLOAD_DIR),
    fetchUrl: fetchOver(host.netFetch),
    run: runTool,
    now: Date.now,
    newId: randomUUID,
    ...wiring,
  };
}

export function updatePlace(isPackaged: boolean, execPath: string, writable: (target: string) => boolean): UpdaterDeps['place'] {
  if (!isPackaged) return { kind: 'unsupported', reason: 'development_build' };
  return installPlace(execPath, writable);
}

export function canWrite(target: string): boolean {
  try {
    accessSync(target, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const UNREPORTED_URL = '';

export function fetchOver(netFetch: NetFetch): FetchUrl {
  return async (url, signal) => {
    const response = await netFetch(url, signal);
    const { body } = response;
    if (body !== null && signal !== undefined) {
      const cancelUnread = () => {
        if (!body.locked) void body.cancel().catch(() => undefined);
      };
      if (signal.aborted) cancelUnread();
      else signal.addEventListener('abort', cancelUnread, { once: true });
    }
    return { status: response.status, url: response.url === UNREPORTED_URL ? null : response.url, chunks: bodyChunks(body) };
  };
}

export async function* bodyChunks(body: ReadableStream<Uint8Array> | null): AsyncGenerator<Uint8Array> {
  if (body === null) return;
  const reader = body.getReader();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      yield value;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}

export const runTool: RunTool = (file, args) =>
  new Promise((resolve) => {
    execFile(file, [...args], { env: TOOL_ENV }, (error, stdout) => resolve({ exitCode: exitCodeOf(error), stdout: String(stdout) }));
  });

function exitCodeOf(error: ExecFileException | null): number {
  if (error === null) return 0;
  return typeof error.code === 'number' ? error.code : TOOL_FAILED_EXIT;
}

export async function removeLeftoversBeside(place: UpdaterDeps['place'], remove: (parent: string) => Promise<string[]>, log: Logger): Promise<void> {
  if (place.kind !== 'ok') return;
  try {
    log('update.leftovers_removed', { parent: place.parent, removed: await remove(place.parent) });
  } catch (error) {
    log('update.leftovers_not_removed', { parent: place.parent, message: error instanceof Error ? error.message : String(error) });
  }
}

export async function tidyUpdatesAtStart(host: Pick<UpdaterHost, 'isPackaged' | 'execPath' | 'userData' | 'version' | 'arch'>, installFailure: string | null, log: Logger): Promise<void> {
  const keepPrevious = installFailure === NOT_RESTORED;
  await removeLeftoversBeside(updatePlace(host.isPackaged, host.execPath, canWrite), (parent) => removeUpdateLeftovers(parent, { keepPrevious }), log);
  await tidyDownloadDir(path.join(host.userData, UPDATE_DOWNLOAD_DIR), { bundleId: APP_BUNDLE_ID, version: host.version, arch: host.arch }, log);
}

export type InstallOnExit ='helper_started' | 'nothing_to_install' | 'sessions_not_closed' | 'check_failed';

export interface InstallOnExitDeps {
  installRequested: () => boolean;
  writeFailure: (reason: InstallFailureReason) => Promise<void>;
  installPaths: () => Promise<InstallPaths | null>;
  spawnHelper: (args: string[]) => void;
  appPid: number;
  failureFile: string;
  opener: string;
  log: Logger;
}

export async function installOnExit(sessionsClosed: boolean, deps: InstallOnExitDeps): Promise<InstallOnExit> {
  const { installRequested, writeFailure, installPaths, spawnHelper, appPid, failureFile, opener, log } = deps;
  if (!installRequested()) return 'nothing_to_install';
  if (!sessionsClosed) {
    log('update.install_skipped', { reason: 'sessions_not_closed' });
    await writeFailure('sessions_not_closed');
    return 'sessions_not_closed';
  }
  const paths = await installPaths();
  if (paths === null) {
    log('update.install_check_failed');
    await writeFailure('check_failed');
    return 'check_failed';
  }
  spawnHelper(installHelperArgs({ appPid, ...paths, failureFile, opener }));
  log('update.helper_started', { ...paths, failureFile });
  return 'helper_started';
}

export function spawnDetachedHelper(args: string[], log: Logger): void {
  const helper = spawn(HELPER_SHELL, args, { detached: true, stdio: 'ignore', env: TOOL_ENV });
  helper.on('error', (error) => log('update.helper_failed', { message: error.message }));
  helper.unref();
}
