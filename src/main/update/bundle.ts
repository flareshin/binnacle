import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PREVIOUS_BUNDLE_NAME } from '../../shared/update.ts';

export const APP_BUNDLE_NAME = 'binnacle.app';
export const STAGING_PREFIX = '.binnacle-update-';
export { PREVIOUS_BUNDLE_NAME };
const DITTO = '/usr/bin/ditto';
const PLUTIL = '/usr/bin/plutil';
const CODESIGN = '/usr/bin/codesign';
const RM = '/bin/rm';
const runFile = promisify(execFile);
const TRANSLOCATED = '/AppTranslocation/';
const MOUNTED_VOLUMES = '/Volumes/';

export type RunTool = (file: string, args: readonly string[]) => Promise<{ exitCode: number; stdout: string }>;

export type InstallPlace = { kind: 'ok'; bundle: string; parent: string } | { kind: 'unsupported'; reason: 'not_a_bundle' | 'translocated' | 'on_a_volume' | 'not_writable' };

export type BundleFailure = 'extract_failed' | 'unexpected_contents' | 'not_a_real_bundle' | 'other_app' | 'other_version' | 'signature_broken';

export const CONTENT_FAILURES: readonly BundleFailure[] = ['unexpected_contents', 'not_a_real_bundle', 'other_app', 'other_version', 'signature_broken'];

export type StagedBundle = { kind: 'staged'; bundle: string; stagingDir: string } | { kind: 'failed'; reason: BundleFailure };

export interface ExpectedBundle {
  bundleId: string;
  version: string;
}

export function installPlace(executable: string, canWrite: (target: string) => boolean): InstallPlace {
  const bundle = path.dirname(path.dirname(path.dirname(executable)));
  if (path.basename(bundle) !== APP_BUNDLE_NAME || path.basename(path.dirname(executable)) !== 'MacOS') return { kind: 'unsupported', reason: 'not_a_bundle' };
  if (bundle.includes(TRANSLOCATED)) return { kind: 'unsupported', reason: 'translocated' };
  if (bundle.startsWith(MOUNTED_VOLUMES)) return { kind: 'unsupported', reason: 'on_a_volume' };
  const parent = path.dirname(bundle);
  if (!canWrite(parent) || !canWrite(bundle)) return { kind: 'unsupported', reason: 'not_writable' };
  return { kind: 'ok', bundle, parent };
}

export async function stageBundle(zipFile: string, stagingDir: string, expected: ExpectedBundle, run: RunTool): Promise<StagedBundle> {
  let staged: StagedBundle | null = null;
  try {
    staged = await checkedBundle(zipFile, stagingDir, expected, run);
    return staged;
  } finally {
    if (staged?.kind !== 'staged') await removeTree(stagingDir);
  }
}

export async function removeUpdateLeftovers(parent: string, options: { keepPrevious: boolean } = { keepPrevious: false }): Promise<string[]> {
  const leftovers = (await readdir(parent)).filter((name) => (name === PREVIOUS_BUNDLE_NAME && !options.keepPrevious) || name.startsWith(STAGING_PREFIX));
  for (const name of leftovers) await removeTree(path.join(parent, name));
  return leftovers;
}

async function removeTree(target: string): Promise<void> {
  await runFile(RM, ['-rf', '--', target], { env: {} });
}

async function checkedBundle(zipFile: string, stagingDir: string, expected: ExpectedBundle, run: RunTool): Promise<StagedBundle> {
  await mkdir(stagingDir, { mode: 0o700 });
  if ((await run(DITTO, ['-x', '-k', zipFile, stagingDir])).exitCode !== 0) return { kind: 'failed', reason: 'extract_failed' };
  const entries = await readdir(stagingDir);
  if (entries.length !== 1 || entries[0] !== APP_BUNDLE_NAME) return { kind: 'failed', reason: 'unexpected_contents' };
  const bundle = path.join(stagingDir, APP_BUNDLE_NAME);
  const failure = await checkStagedBundle(bundle, expected, run);
  return failure === null ? { kind: 'staged', bundle, stagingDir } : { kind: 'failed', reason: failure };
}

export async function checkStagedBundle(bundle: string, expected: ExpectedBundle, run: RunTool): Promise<BundleFailure | null> {
  const found = await lstat(bundle).catch(() => null);
  if (found === null || !found.isDirectory()) return 'not_a_real_bundle';
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  if ((await plistValue(run, plist, 'CFBundleIdentifier')) !== expected.bundleId) return 'other_app';
  if ((await plistValue(run, plist, 'CFBundleShortVersionString')) !== expected.version) return 'other_version';
  if ((await run(CODESIGN, ['--verify', '--deep', '--strict', bundle])).exitCode !== 0) return 'signature_broken';
  return null;
}

async function plistValue(run: RunTool, plist: string, key: string): Promise<string | null> {
  const read = await run(PLUTIL, ['-extract', key, 'raw', '-o', '-', plist]);
  return read.exitCode === 0 ? read.stdout.trim() : null;
}
