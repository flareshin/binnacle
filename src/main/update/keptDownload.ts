import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../log.ts';
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile.ts';
import type { ExpectedFile } from './download.ts';
import { zipNameFor, type RunningApp } from './manifest.ts';
import { isNewerVersion, parseReleaseVersion } from './version.ts';

export const KEPT_RECORD_NAME = 'kept-update.json';
export const KEPT_OUTCOMES = ['verified', 'refused'] as const;
export type KeptOutcome = (typeof KEPT_OUTCOMES)[number];

export interface KeptRecord {
  version: string;
  sha512: string;
  outcome: KeptOutcome;
}

const SHA512_HEX = /^[0-9a-f]{128}$/;

export async function readKeptRecord(dir: string, log: Logger): Promise<KeptRecord | null> {
  const file = path.join(dir, KEPT_RECORD_NAME);
  let value: unknown;
  try {
    value = readJsonFile(file);
  } catch (error) {
    log('update.kept_record_unread', { file, message: messageOf(error) });
    return null;
  }
  if (value === undefined) return null;
  const record = keptRecordOf(value);
  if (record === null) log('update.kept_record_malformed', { file });
  return record;
}

export function writeKeptRecord(dir: string, record: KeptRecord): void {
  writeJsonFileAtomic(path.join(dir, KEPT_RECORD_NAME), record);
}

export async function keptZipMatches(file: string, expected: ExpectedFile): Promise<boolean> {
  const found = await lstat(file).catch(() => null);
  if (found === null || !found.isFile() || found.size !== expected.size) return false;
  const hash = createHash('sha512');
  try {
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  } catch {
    return false;
  }
  return hash.digest('hex') === expected.sha512;
}

export async function tidyDownloadDir(dir: string, running: RunningApp, log: Logger): Promise<void> {
  let entries: string[];
  try {
    const found = await lstat(dir);
    if (found.isSymbolicLink()) {
      await unlink(dir);
      log('update.downloads_link_removed', { dir });
      return;
    }
    entries = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('update.downloads_not_tidied', { dir, message: messageOf(error) });
    return;
  }
  const kept = keptNames(await readKeptRecord(dir, log), running);
  const removed = entries.filter((name) => !kept.has(name)).sort();
  try {
    for (const name of removed) await rm(path.join(dir, name), { recursive: true, force: true });
  } catch (error) {
    log('update.downloads_not_tidied', { dir, message: messageOf(error) });
    return;
  }
  if (removed.length > 0) log('update.downloads_tidied', { removed });
}

function keptNames(record: KeptRecord | null, running: RunningApp): ReadonlySet<string> {
  const runningVersion = parseReleaseVersion(running.version);
  if (record === null || runningVersion === null || !isNewerVersion(parseReleaseVersion(record.version)!, runningVersion)) return new Set();
  if (record.outcome === 'refused') return new Set([KEPT_RECORD_NAME]);
  return new Set([KEPT_RECORD_NAME, zipNameFor(record.version, running.arch)]);
}

function keptRecordOf(value: unknown): KeptRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { version, sha512, outcome } = value as Record<string, unknown>;
  if (typeof version !== 'string' || parseReleaseVersion(version) === null) return null;
  if (typeof sha512 !== 'string' || !SHA512_HEX.test(sha512)) return null;
  if (!(KEPT_OUTCOMES as readonly unknown[]).includes(outcome)) return null;
  return { version, sha512, outcome: outcome as KeptOutcome };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
