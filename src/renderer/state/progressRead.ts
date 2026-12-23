import type { BinnacleApi } from '../../shared/ipc.ts';
import type { ProgressList } from '../../shared/progress.ts';

export const PROGRESS_NOT_READ = 'Could not read Progress.';

export function readProgressList(api: Pick<BinnacleApi, 'progressList'>, worktreeId: string): Promise<ProgressList> {
  return api.progressList(worktreeId).catch(() => ({ kind: 'failed', error: PROGRESS_NOT_READ }));
}
