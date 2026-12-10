export interface WorktreeEntry {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  locked: boolean;
}

const BRANCH_PREFIX = 'refs/heads/';

export function parseWorktreePorcelain(stdout: string): WorktreeEntry[] {
  return stdout
    .split(/\n\n+/)
    .map((block) => block.split('\n').filter((line) => line.length > 0))
    .filter((lines) => lines[0]?.startsWith('worktree '))
    .map((lines) => {
      const field = (key: string) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1) ?? null;
      const ref = field('branch');
      return {
        path: field('worktree') ?? '',
        head: field('HEAD'),
        branch: ref === null ? null : ref.startsWith(BRANCH_PREFIX) ? ref.slice(BRANCH_PREFIX.length) : ref,
        bare: lines.includes('bare'),
        locked: lines.some((line) => line === 'locked' || line.startsWith('locked ')),
      };
    });
}
