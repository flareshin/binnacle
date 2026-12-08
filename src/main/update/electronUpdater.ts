import { execFile, spawn, type ExecFileException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import type { ClientRequest } from 'electron';
import type { Logger } from '../log.ts';
import { installPlace, removeUpdateLeftovers, type RunTool } from './bundle.ts';
import { DEFAULT_FETCH_RULES, type FetchUrl } from './download.ts';
import { HELPER_SHELL, installHelperArgs, type InstallFailureReason } from './installHelper.ts';
import { tidyDownloadDir } from './keptDownload.ts';
import type { UpdateOverrides } from './releaseKeys.ts';
import type { InstallCheck, UpdaterDeps } from './updater.ts';

export const APP_BUNDLE_ID = 'io.github.flareshin.binnacle';
export const UPDATE_DOWNLOAD_DIR = 'updates';
const TOOL_ENV = { PATH: '/usr/bin:/bin' };
const NOT_RESTORED: InstallFailureReason = 'not_restored';

export const UPDATE_REQUEST = { redirect: 'manual', credentials: 'omit', cache: 'no-store' } as const;
export const REQUEST_ABORTED = 'the request was stopped';
export const BODY_NOT_READABLE = 'the response body cannot be read as a stream';

export type UpdateRequestOptions = typeof UPDATE_REQUEST & { url: string };

export type NetRequest = Pick<ClientRequest, 'on' | 'followRedirect' | 'abort' | 'end'>;

export type OpenRequest = (options: UpdateRequestOptions) => NetRequest;

export interface UpdaterHost {
  isPackaged: boolean;
  execPath: string;
  userData: string;
  version: string;
  arch: string;
  request: OpenRequest;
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
    fetchUrl: fetchOver(host.request),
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

export function fetchOver(openRequest: OpenRequest): FetchUrl {
  return (url, signal, followHop) =>
    new Promise((resolve, reject) => {
      const request = openRequest({ url, ...UPDATE_REQUEST });
      request.on('redirect', (_statusCode, _method, redirectUrl) => {
        if (followHop(redirectUrl)) request.followRedirect();
        else request.abort();
      });
      request.on('response', (response) => {
        response.on('error', () => undefined);
        const chunks = streamedBody(response);
        if (chunks !== null) return resolve({ status: response.statusCode, chunks });
        request.abort();
        reject(new Error(BODY_NOT_READABLE));
      });
      request.on('error', reject);
      request.on('abort', () => reject(new Error(REQUEST_ABORTED)));
      signal.addEventListener('abort', () => request.abort(), { once: true });
      request.end();
      if (signal.aborted) request.abort();
    });
}

function streamedBody(response: object): AsyncIterable<Uint8Array> | null {
  return Symbol.asyncIterator in response ? (response as AsyncIterable<Uint8Array>) : null;
}

export const runTool: RunTool = (file, args) =>
  new Promise((resolve) => {
    execFile(file, [...args], { env: TOOL_ENV }, (error, stdout) => resolve({ exitCode: exitCodeOf(error), stdout: String(stdout) }));
  });

function exitCodeOf(error: ExecFileException | null): number | null {
  if (error === null) return 0;
  return typeof error.code === 'number' ? error.code : null;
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

export type InstallOnExit = 'helper_started' | 'nothing_to_install' | 'sessions_not_closed' | 'check_failed' | 'tool_failed';

export interface InstallOnExitDeps {
  installRequested: () => boolean;
  writeFailure: (reason: InstallFailureReason) => Promise<void>;
  installPaths: () => Promise<InstallCheck>;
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
  const check = await installPaths();
  if (check.kind === 'refused') {
    log('update.install_check_failed', { reason: check.reason });
    await writeFailure(check.reason);
    return check.reason;
  }
  spawnHelper(installHelperArgs({ appPid, ...check.paths, failureFile, opener }));
  log('update.helper_started', { ...check.paths, failureFile });
  return 'helper_started';
}

export function spawnDetachedHelper(args: string[], log: Logger): void {
  const helper = spawn(HELPER_SHELL, args, { detached: true, stdio: 'ignore', env: TOOL_ENV });
  helper.on('error', (error) => log('update.helper_failed', { message: error.message }));
  helper.unref();
}
