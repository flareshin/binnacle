import { lstatSync, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import type { CodexChange } from './codexChanges.ts';

const REFUSED_NAMES: ReadonlySet<string> = new Set(['.git', '.claude', '.codex', '.agents', '.mcp.json']);
const FORMAT_CHARS = /\p{Cf}/gu;

export interface EditTarget {
  file: string;
  real: string;
  exists: boolean;
}

export type EditTargets = { ok: true; targets: EditTarget[] } | { ok: false; reason: string };

export function editTargets(cwd: string, changes: readonly CodexChange[]): EditTargets {
  const files = changes.flatMap((change) => (change.movePath === null ? [change.path] : [change.path, change.movePath]));
  const root = realPathOf(cwd);
  if (root === null) return { ok: false, reason: 'the worktree folder cannot be read' };
  const targets: EditTarget[] = [];
  for (const file of files) {
    const checked = targetOf({ cwd, root }, file);
    if (typeof checked === 'string') return { ok: false, reason: checked };
    targets.push(checked);
  }
  return { ok: true, targets };
}

export function sameTargets(before: readonly EditTarget[], now: readonly EditTarget[]): boolean {
  return before.length === now.length && before.every((target, index) => target.file === now[index]?.file && target.real === now[index].real && target.exists === now[index].exists);
}

function targetOf({ cwd, root }: { cwd: string; root: string }, file: string): EditTarget | string {
  if (!path.isAbsolute(file) || path.normalize(file) !== file) return `${file} is not a full path`;
  const written = insidePath(cwd, file) ?? insidePath(root, file);
  const real = realPathOf(file);
  const reached = real === null ? null : insidePath(root, real);
  if (written === null || real === null || reached === null) return `${file} is outside the worktree, or a link that leads out of it`;
  if ([...written, ...reached].some(isRefusedName)) return `${file} is in a folder or file binnacle never lets Codex change (${[...REFUSED_NAMES].join(', ')})`;
  const stats = statsOf(real);
  if (stats !== null && !stats.isFile()) return `${file} is not a regular file`;
  if (stats !== null && stats.nlink > 1) return `${file} has another name on this disk that would change too`;
  return { file, real, exists: stats !== null };
}

function insidePath(root: string, file: string): string[] | null {
  const segments = path.relative(root, file).split(path.sep);
  return segments[0] === '' || segments[0] === '..' ? null : segments;
}

function isRefusedName(name: string): boolean {
  return REFUSED_NAMES.has(name.normalize('NFKC').replace(FORMAT_CHARS, '').toLowerCase());
}

export function realPathOf(file: string): string | null {
  try {
    return realpathSync(file);
  } catch (error) {
    if (!isMissing(error) || statsOf(file) !== null) return null;
  }
  const parent = path.dirname(file);
  const realParent = parent === file ? null : realPathOf(parent);
  return realParent === null ? null : path.join(realParent, path.basename(file));
}

function statsOf(file: string): Stats | null {
  return lstatSync(file, { throwIfNoEntry: false }) ?? null;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
