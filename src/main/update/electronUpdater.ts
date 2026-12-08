import { execFile, type ExecFileException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../log.ts';
import { installPlace, type RunTool } from './bundle.ts';
import type { FetchUrl } from './download.ts';
import { RELEASE_FEED, RELEASE_KEYS } from './releaseKeys.ts';
import type { SwapOutcome, UpdaterDeps } from './updater.ts';

export const APP_BUNDLE_ID = 'io.github.flareshin.binnacle';
export const UPDATE_DOWNLOAD_DIR = 'updates';
const TOOL_ENV = { PATH: '/usr/bin:/bin' };
const TOOL_FAILED_EXIT = 127;

export interface WebResponse {
  status: number;
  body: ReadableStream<Uint8Array> | null;
}

export type NetFetch = (url: string) => Promise<WebResponse>;

export interface UpdaterHost {
  isPackaged: boolean;
  execPath: string;
  userData: string;
  version: string;
  arch: string;
  netFetch: NetFetch;
}

export function updaterDeps(host: UpdaterHost, wiring: Pick<UpdaterDeps, 'onChange' | 'log'>): UpdaterDeps {
  return {
    releaseKeys: RELEASE_KEYS,
    feedBase: RELEASE_FEED,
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

export function fetchOver(netFetch: NetFetch): FetchUrl {
  return async (url) => {
    const response = await netFetch(url);
    return { status: response.status, chunks: bodyChunks(response.body) };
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

export async function swapThenRelaunch(swap: () => Promise<SwapOutcome>, relaunch: () => void): Promise<SwapOutcome> {
  const outcome = await swap();
  if (outcome === 'swapped') relaunch();
  return outcome;
}
