import { realpathSync } from 'node:fs';
import path from 'node:path';

export function scratchRepoRefusal(repo: string, scratchRoots: readonly string[]): string | null {
  if (!path.isAbsolute(repo)) return `repo path is not absolute: ${repo}`;
  const real = realPath(repo);
  if (real === null) return `repo path does not exist: ${repo}`;
  const roots = scratchRoots.flatMap((root) => realPath(root) ?? []);
  if (roots.some((root) => real.startsWith(`${root}${path.sep}`))) return null;
  return `repo ${real} is not under a scratch folder (${roots.join(', ')})`;
}

function realPath(file: string): string | null {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
}
