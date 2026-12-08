import path from 'node:path';
import type { FinderPlace } from './appMenu.ts';

export const MAIN_LOG_NAME = 'main.log';
export const NOTICES_NAME = 'THIRD-PARTY-NOTICES.md';

export interface FinderDirs {
  logs: string;
  data: string;
  resources: string;
  stateFile: string;
}

export type FinderTarget = { kind: 'item'; path: string } | { kind: 'folder'; path: string };

export function finderTarget(place: FinderPlace, dirs: FinderDirs, exists: (file: string) => boolean): FinderTarget {
  const folder = FOLDER_OF[place](dirs);
  const file = path.join(folder, FILE_OF[place](dirs));
  return exists(file) ? { kind: 'item', path: file } : { kind: 'folder', path: folder };
}

const FOLDER_OF: Record<FinderPlace, (dirs: FinderDirs) => string> = {
  logs: (dirs) => dirs.logs,
  data: (dirs) => dirs.data,
  notices: (dirs) => dirs.resources,
};

const FILE_OF: Record<FinderPlace, (dirs: FinderDirs) => string> = {
  logs: () => MAIN_LOG_NAME,
  data: (dirs) => dirs.stateFile,
  notices: () => NOTICES_NAME,
};
