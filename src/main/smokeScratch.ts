import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatItem } from '../shared/chat.ts';
import type { GitRunner } from './git.ts';

export const SCRATCH_ROOTS = [os.tmpdir(), '/private/tmp'];

export function scratchRepoRefusal(repo: string, scratchRoots: readonly string[]): string | null {
  if (!path.isAbsolute(repo)) return `repo path is not absolute: ${repo}`;
  const real = realPath(repo);
  if (real === null) return `repo path does not exist: ${repo}`;
  if (underScratchRoot(real, scratchRoots)) return null;
  return `repo ${real} is not under a scratch folder (${realRoots(scratchRoots).join(', ')})`;
}

export async function scratchGitRepoRefusal(repo: string, scratchRoots: readonly string[], git: GitRunner): Promise<string | null> {
  const pathRefusal = scratchRepoRefusal(repo, scratchRoots);
  if (pathRefusal !== null) return pathRefusal;
  const listed = await git('commonGitDir', repo);
  if (!listed.ok) return `git could not name the common git directory of ${repo}: ${listed.stderr.trim()}`;
  const gitDir = listed.stdout.trim();
  const real = path.isAbsolute(gitDir) ? realPath(gitDir) : null;
  if (real === null) return `the common git directory of ${repo} is not an existing absolute path: ${gitDir}`;
  if (underScratchRoot(real, scratchRoots)) return null;
  return `the common git directory ${real} of ${repo} is not under a scratch folder (${realRoots(scratchRoots).join(', ')})`;
}

export type PlanPermissionAnswer = { choice: 'Allow once' | 'Deny'; tool: string; target: string };

export function planPermissionAnswer(items: readonly ChatItem[], askedTool: string): PlanPermissionAnswer | null {
  const pending = items.find((item): item is Extract<ChatItem, { kind: 'permission' }> => item.kind === 'permission' && item.resolution === null);
  if (!pending) return null;
  return { choice: pending.tool === askedTool ? 'Allow once' : 'Deny', tool: pending.tool, target: pending.target };
}

export function claudeTextAfterAnsweredQuestion(items: readonly ChatItem[]): string {
  const at = items.findLastIndex((item) => item.kind === 'question');
  const question = items[at];
  if (question?.kind !== 'question' || question.resolution === null) return '';
  return items
    .slice(at + 1)
    .flatMap((item) => (item.kind === 'message' && item.author === 'Claude' ? [item.text] : []))
    .join('\n');
}

function underScratchRoot(real: string, scratchRoots: readonly string[]): boolean {
  return realRoots(scratchRoots).some((root) => real.startsWith(`${root}${path.sep}`));
}

function realRoots(scratchRoots: readonly string[]): string[] {
  return scratchRoots.flatMap((root) => realPath(root) ?? []);
}

function realPath(file: string): string | null {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
}
