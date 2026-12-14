import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { KeelLessReason } from '../shared/ipc.ts';
import type { GitRunner } from './git.ts';

export const GATED_REPOS_FILE = 'gated-repos.tsv';
export const ORIGIN_HEADER = 'origin';
export const LINE_BREAK = /\r\n|\r|\n/;
export const BLANK_LINE = /^[^\S﻿]*$/;
const KEEL_EDGE_SPACE = /^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g;
export const ORIGIN_UNREADABLE = 'the origin remote could not be read';

export type GatedRegistry = { kind: 'none' } | { kind: 'rows'; keys: readonly string[] } | { kind: 'broken'; detail: string };

export type KeelLessDecision = { run: true; registry: 'none' | 'rows' } | { run: false; reason: KeelLessReason; detail: string };

export function gatedReposFile(overlayDir: string): string {
  return path.join(overlayDir, GATED_REPOS_FILE);
}

export function normalizeRepoKey(origin: string | null | undefined): string | null {
  if (!origin) return null;
  const trimmed = origin.replace(KEEL_EDGE_SPACE, '').replace(/\/+$/, '');
  const withoutSuffix = trimmed.endsWith('.git') ? trimmed.slice(0, -'.git'.length) : trimmed;
  const segments = withoutSuffix.replaceAll(':', '/').split('/').filter((segment) => segment);
  return segments.length >= 2 ? segments.slice(-2).join('/').toLowerCase() : null;
}

export function parseGatedRegistry(text: string): GatedRegistry {
  const content = text.split(LINE_BREAK).filter((line) => !BLANK_LINE.test(line) && !line.startsWith('#'));
  if (content.length === 0) return { kind: 'none' };
  const [header, ...rows] = content as [string, ...string[]];
  if (firstField(header) !== ORIGIN_HEADER) return { kind: 'broken', detail: `the first line does not start with the ${ORIGIN_HEADER} header` };
  const keys: string[] = [];
  for (const row of rows) {
    const origin = firstField(row);
    if (origin.trim() === '') return { kind: 'broken', detail: 'a row has an empty origin field' };
    keys.push(origin.toLowerCase());
  }
  return keys.length === 0 ? { kind: 'none' } : { kind: 'rows', keys };
}

export function readGatedRegistry(file: string): GatedRegistry {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';
    return code === 'ENOENT' ? { kind: 'none' } : { kind: 'broken', detail: `${GATED_REPOS_FILE} could not be read (${code})` };
  }
  return parseGatedRegistry(text);
}

export function keelLessDecision(registry: GatedRegistry, originKey: string | null): KeelLessDecision {
  if (registry.kind === 'none') return { run: true, registry: 'none' };
  if (registry.kind === 'broken') return { run: false, reason: 'registry_broken', detail: registry.detail };
  if (originKey === null) return { run: false, reason: 'origin_unknown', detail: ORIGIN_UNREADABLE };
  if (registry.keys.includes(originKey)) return { run: false, reason: 'listed', detail: originKey };
  return { run: true, registry: 'rows' };
}

function firstField(line: string): string {
  return line.split('\t', 1)[0] ?? '';
}

export async function readOriginKey(git: GitRunner, cwd: string): Promise<string | null> {
  const result = await git('originUrl', cwd);
  return result.ok ? normalizeRepoKey(result.stdout) : null;
}
