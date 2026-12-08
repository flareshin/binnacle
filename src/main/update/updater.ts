import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateState, UpdateStep } from '../../shared/update.ts';
import type { Logger } from '../log.ts';
import { checkStagedBundle, CONTENT_FAILURES, PREVIOUS_BUNDLE_NAME, stageBundle, STAGING_PREFIX, type InstallPlace, type RunTool } from './bundle.ts';
import { DEFAULT_FETCH_RULES, downloadVerified, fetchSmall, type DownloadResult, type FetchRules, type FetchUrl } from './download.ts';
import type { InstallFailureReason } from './installHelper.ts';
import { keptZipMatches, readKeptRecord, writeKeptRecord } from './keptDownload.ts';
import { judgeManifest, MAX_MANIFEST_BYTES, type RunningApp, type UpdateManifest } from './manifest.ts';

export const MANIFEST_NAME = 'update.json';
export const SIGNATURE_NAME = 'update.json.sig';
export const REFUSED_BEFORE = 'refused_before: this release failed its check before, so it was not downloaded again';
const PARTIAL_SUFFIX = '.partial';
const MAX_SIGNATURE_BYTES = 1024;
const HTTP_NOT_FOUND = '404';
const PROGRESS_STEP_BYTES = 2 * 1024 * 1024;

export type CheckTrigger = 'manual' | 'automatic';

export interface UpdaterDeps {
  releaseKeys: readonly string[];
  feedBase: string;
  running: RunningApp;
  place: InstallPlace | { kind: 'unsupported'; reason: 'development_build' };
  downloadDir: string;
  fetchUrl: FetchUrl;
  run: RunTool;
  now: () => number;
  newId: () => string;
  onChange: (state: UpdateState) => void;
  log: Logger;
  fetchRules?: FetchRules;
}

export interface InstallPaths {
  installed: string;
  staged: string;
  previous: string;
}

export type InstallRefusal = Extract<InstallFailureReason, 'check_failed' | 'tool_failed'>;

export type InstallCheck = { kind: 'install'; paths: InstallPaths } | { kind: 'refused'; reason: InstallRefusal };

export const NOTHING_STAGED: InstallCheck = { kind: 'refused', reason: 'check_failed' };

export class Updater {
  readonly #deps: UpdaterDeps;
  #state: UpdateState;
  #staged: string | null = null;
  #installOnQuit = false;
  #step: UpdateStep = 'check';

  constructor(deps: UpdaterDeps) {
    this.#deps = deps;
    this.#state = initialState(deps);
  }

  state(): UpdateState {
    return this.#state;
  }

  async check(trigger: CheckTrigger = 'automatic'): Promise<void> {
    const { place } = this.#deps;
    const busy = this.#state.phase === 'checking' || this.#state.phase === 'downloading' || this.#state.phase === 'ready';
    if (this.#state.phase === 'off' || busy || place.kind !== 'ok') return;
    this.#step = 'check';
    this.#set({ phase: 'checking' });
    try {
      await this.#checkAndStage(place.parent, trigger);
    } catch (error) {
      this.#fail(this.#step, error instanceof Error ? error.message : String(error));
    }
  }

  requestInstallOnQuit(): boolean {
    if (this.#state.phase !== 'ready') return false;
    this.#installOnQuit = true;
    return true;
  }

  async installPaths(): Promise<InstallCheck> {
    const { place, run, running } = this.#deps;
    const staged = this.#staged;
    if (!this.#installOnQuit || staged === null || place.kind !== 'ok' || this.#state.phase !== 'ready') return NOTHING_STAGED;
    const failure = await checkStagedBundle(staged, { bundleId: running.bundleId, version: this.#state.version }, run);
    if (failure !== null) {
      this.#installOnQuit = false;
      this.#staged = null;
      this.#fail('install', failure);
      return { kind: 'refused', reason: failure === 'tool_failed' ? 'tool_failed' : 'check_failed' };
    }
    return { kind: 'install', paths: { installed: place.bundle, staged, previous: path.join(place.parent, PREVIOUS_BUNDLE_NAME) } };
  }

  async #checkAndStage(parent: string, trigger: CheckTrigger): Promise<void> {
    const { feedBase, fetchUrl, releaseKeys, running, now } = this.#deps;
    const rules = this.#fetchRules();
    const manifestBytes = await fetchSmall(fetchUrl, `${feedBase}/latest/download/${MANIFEST_NAME}`, MAX_MANIFEST_BYTES, rules);
    if ('kind' in manifestBytes) return this.#feedUnreachable(manifestBytes);
    const signature = await fetchSmall(fetchUrl, `${feedBase}/latest/download/${SIGNATURE_NAME}`, MAX_SIGNATURE_BYTES, rules);
    if ('kind' in signature) return this.#feedUnreachable(signature);
    const verdict = judgeManifest(manifestBytes, Buffer.from(signature).toString('utf8'), releaseKeys, running);
    if (verdict.kind === 'refused') return this.#fail('verify', verdict.reason);
    if (verdict.kind === 'current') {
      this.#deps.log('update.current', { version: verdict.version });
      return this.#set({ phase: 'idle', checkedAt: now(), foundNothing: false });
    }
    await this.#fetchAndStage(verdict.manifest, parent, trigger);
  }

  async #fetchAndStage(manifest: UpdateManifest, parent: string, trigger: CheckTrigger): Promise<void> {
    const { run, running, downloadDir, newId, log } = this.#deps;
    const zipFile = path.join(downloadDir, manifest.zipName);
    const expected = { size: manifest.zipSize, sha512: manifest.zipSha512 };
    const kept = await readKeptRecord(downloadDir, log);
    if (kept?.outcome === 'refused' && kept.sha512 === manifest.zipSha512) {
      if (trigger === 'automatic') {
        log('update.refused_before', { version: manifest.version });
        return this.#fail('verify', REFUSED_BEFORE);
      }
      log('update.refused_record_ignored', { version: manifest.version });
    }
    const reusable = kept?.outcome === 'verified' && kept.version === manifest.version && kept.sha512 === manifest.zipSha512 && (await keptZipMatches(zipFile, expected));
    if (reusable) log('update.kept_zip_used', { version: manifest.version });
    else if (!(await this.#download(manifest, zipFile))) return;
    this.#step = 'verify';
    const staged = await stageBundle(zipFile, path.join(parent, `${STAGING_PREFIX}${newId()}`), { bundleId: running.bundleId, version: manifest.version }, run);
    if (staged.kind === 'failed') {
      if (CONTENT_FAILURES.includes(staged.reason)) await this.#keepRefusal(manifest, zipFile);
      return this.#fail('verify', staged.reason);
    }
    this.#staged = staged.bundle;
    log('update.ready', { version: manifest.version });
    this.#set({ phase: 'ready', version: manifest.version, notes: manifest.notes });
  }

  async #download(manifest: UpdateManifest, zipFile: string): Promise<boolean> {
    const { feedBase, fetchUrl, downloadDir } = this.#deps;
    this.#step = 'download';
    await rm(downloadDir, { recursive: true, force: true });
    await mkdir(downloadDir, { recursive: true, mode: 0o700 });
    const partial = `${zipFile}${PARTIAL_SUFFIX}`;
    let reported = 0;
    this.#set({ phase: 'downloading', version: manifest.version, receivedBytes: 0, totalBytes: manifest.zipSize });
    const saved = await downloadVerified(fetchUrl, `${feedBase}/download/v${manifest.version}/${manifest.zipName}`, partial, { size: manifest.zipSize, sha512: manifest.zipSha512 }, (receivedBytes) => {
      if (receivedBytes - reported < PROGRESS_STEP_BYTES && receivedBytes !== manifest.zipSize) return;
      reported = receivedBytes;
      this.#set({ phase: 'downloading', version: manifest.version, receivedBytes, totalBytes: manifest.zipSize });
    }, this.#fetchRules());
    if (saved.kind === 'failed') {
      this.#fail('download', `${saved.reason}: ${saved.detail}`);
      return false;
    }
    await rename(partial, zipFile);
    writeKeptRecord(downloadDir, { version: manifest.version, sha512: manifest.zipSha512, outcome: 'verified' });
    return true;
  }

  async #keepRefusal(manifest: UpdateManifest, zipFile: string): Promise<void> {
    writeKeptRecord(this.#deps.downloadDir, { version: manifest.version, sha512: manifest.zipSha512, outcome: 'refused' });
    await rm(zipFile, { force: true });
  }

  #feedUnreachable(result: DownloadResult): void {
    if (result.kind !== 'failed') return;
    if (result.reason === 'http_status' && result.detail === HTTP_NOT_FOUND) return this.#set({ phase: 'idle', checkedAt: this.#deps.now(), foundNothing: true });
    this.#fail('check', `${result.reason}: ${result.detail}`);
  }

  #fetchRules(): FetchRules {
    return this.#deps.fetchRules ?? DEFAULT_FETCH_RULES;
  }

  #fail(step: UpdateStep, reason: string): void {
    this.#deps.log('update.failed', { step, reason });
    this.#set({ phase: 'failed', step, reason });
  }

  #set(state: UpdateState): void {
    this.#state = state;
    this.#deps.onChange(state);
  }
}

function initialState(deps: UpdaterDeps): UpdateState {
  if (deps.place.kind === 'unsupported') return { phase: 'off', reason: deps.place.reason };
  if (deps.releaseKeys.length === 0) return { phase: 'off', reason: 'no_release_key' };
  return { phase: 'idle', checkedAt: null, foundNothing: false };
}
