import { lineNumbers, patchLineKinds, type DiffFile, type FileDiff } from '../../shared/diff.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { limitedDiffRead } from './diffReads.ts';
import type { OverviewRow } from './overview.ts';

type Reader = Pick<BinnacleApi, 'diffSummary' | 'diffFile'>;
export type Target = Pick<OverviewRow, 'projectId' | 'projectName' | 'worktreeId' | 'name' | 'folderGone'>;
type Change = { row: Target; file: DiffFile };
export type Overlap = { path: string; rows: Target[]; risk: string | null; partial: boolean };
export type Report = { overlaps: Overlap[]; unavailable: Target[] };

const PATCH_BUDGET = 60;

export async function scanOverlaps(rows: Target[], api: Reader, cancelled: () => boolean): Promise<Report> {
  const unavailable: Target[] = [];
  const groups = new Map<string, Map<string, Change>>();
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.projectId, (totals.get(row.projectId) ?? 0) + 1);
  for (const row of rows) {
    if (cancelled()) break;
    if (totals.get(row.projectId) === 1) continue;
    const summary = row.folderGone ? null : await limitedDiffRead(() => api.diffSummary(row.worktreeId)).catch(() => null);
    if (summary?.kind !== 'read') {
      unavailable.push(row);
      continue;
    }
    for (const file of summary.files) {
      const key = JSON.stringify([row.projectId, file.path]);
      const group = groups.get(key) ?? new Map<string, Change>();
      group.set(row.worktreeId, { row, file });
      groups.set(key, group);
    }
  }
  const overlaps: Overlap[] = [];
  let remaining = PATCH_BUDGET;
  for (const group of groups.values()) {
    if (cancelled()) break;
    if (group.size < 2) continue;
    const changes = [...group.values()];
    const inspected = changes.slice(0, remaining);
    remaining -= inspected.length;
    const patches = await Promise.all(inspected.map(change => readPatch(api, change, cancelled)));
    const risk = conflictReason(patches);
    const partial = inspected.length < changes.length || patches.includes(null) || new Set(patches.map(patch => patch?.base)).size > 1;
    overlaps.push({ path: changes[0]!.file.path, rows: changes.map(change => change.row), risk, partial });
  }
  overlaps.sort((a, b) => Number(!!b.risk) - Number(!!a.risk) || a.path.localeCompare(b.path));
  return { overlaps, unavailable };
}

async function readPatch(api: Reader, { row, file }: Change, cancelled: () => boolean) {
  if (file.binary) return null;
  const patch = await limitedDiffRead(async () => {
    if (cancelled()) return null;
    return api.diffFile(row.worktreeId, file.path, file.change, false);
  }).catch(() => null);
  if (!patch || patch.path !== file.path || patch.kind !== 'lines' || patch.limit) return null;
  return patchEdits(patch, file.change === 'untracked');
}

interface Patch {
  base: string;
  removed: boolean;
  edits: Map<string, string>;
}

function patchEdits(patch: Extract<FileDiff, { kind: 'lines' }>, untracked: boolean): Patch | null {
  const { lines } = patch;
  const index = lines.find(line => line.startsWith('index '));
  const hash = untracked ? '0' : /^index ([a-f0-9]+)\.\./.exec(index ?? '')?.[1];
  if (!hash) return null;
  const base = /^0+$/.test(hash) ? 'new' : hash;
  const removed = lines.some(line => line.startsWith('deleted file mode '));
  const edits = new Map<string, string>();
  const kinds = patchLineKinds(lines);
  if (base === 'new') {
    edits.set('new file', lines.filter((_, i) => kinds[i] === 'added' || kinds[i] === 'note').join('\n'));
    return { base, removed, edits };
  }
  const numbers = lineNumbers(lines, kinds);
  let after = 0;
  let i = 0;
  while (i < lines.length) {
    const kind = kinds[i];
    if (kind === 'hunk') {
      const header = /^@@ -(\d+)(?:,(\d+))? /.exec(lines[i]!);
      if (!header) return null;
      after = Number(header[1]) - (header[2] === '0' ? 0 : 1);
    }
    if (kind !== 'deleted' && kind !== 'added') {
      after = numbers[i++]!.oldNumber ?? after;
      continue;
    }
    const start = i;
    const points: string[] = [];
    while (kinds[i] === 'deleted' || kinds[i] === 'added' || kinds[i] === 'note') {
      const old = numbers[i++]!.oldNumber;
      if (old !== null) {
        after = old;
        points.push('line ' + old);
      }
    }
    if (!points.length) points.push('after line ' + after);
    const edit = lines.slice(start, i).join('\n');
    for (const point of points) edits.set(point, edit);
  }
  return { base, removed, edits };
}

function conflictReason(patches: (Patch | null)[]): string | null {
  const seen = new Map<string, Patch>();
  for (const patch of patches) {
    if (!patch) continue;
    const previous = seen.get(patch.base);
    if (!previous) {
      seen.set(patch.base, patch);
      continue;
    }
    if (previous.removed !== patch.removed) return 'delete vs edit';
    for (const [point, text] of patch.edits) {
      const prior = previous.edits.get(point);
      if (prior !== undefined && prior !== text) return point;
      previous.edits.set(point, text);
    }
  }
  return null;
}
