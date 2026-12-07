import path from 'node:path';
import { DATA_DIR_NAMES, type DataDirChange, type DataDirValues } from '../shared/ipc.ts';
import { readJsonFile, writeJsonFileAtomic } from './jsonFile.ts';

export const OBSERVED_FILE = 'observed.json';
const FORMAT_VERSION = 1;

export interface SpawnRecord {
  pid: number;
  startedAt: string;
  sessionId: string;
}

export interface ObservedState {
  dataDirsConfirmedAt: string | null;
  lastSeenDataDirs: DataDirValues | null;
  confirmedPluginDirs: string | null;
  spawned: SpawnRecord[];
}

const EMPTY_STATE: ObservedState = { dataDirsConfirmedAt: null, lastSeenDataDirs: null, confirmedPluginDirs: null, spawned: [] };

export class ObservedStore {
  readonly #file: string;
  #state: ObservedState = structuredClone(EMPTY_STATE);

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, OBSERVED_FILE);
  }

  get file(): string {
    return this.#file;
  }

  load(): { ok: true } | { ok: false; error: string } {
    try {
      const stored = readJsonFile(this.#file);
      this.#state = stored === undefined ? structuredClone(EMPTY_STATE) : parseObserved(stored);
      return { ok: true };
    } catch (error) {
      this.#state = structuredClone(EMPTY_STATE);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  state(): ObservedState {
    return structuredClone(this.#state);
  }

  seeDataDirs(current: DataDirValues | null): DataDirChange[] {
    const changes = dataDirChanges(this.#state.lastSeenDataDirs, current);
    if (current !== null) {
      this.#state.lastSeenDataDirs = { ...current };
      this.#save();
    }
    return changes;
  }

  confirmDataDirs(at: Date): void {
    this.#state.dataDirsConfirmedAt = at.toISOString();
    this.#save();
  }

  confirmPluginDirs(value: string): void {
    this.#state.confirmedPluginDirs = value;
    this.#save();
  }

  addSpawn(record: SpawnRecord): void {
    this.#state.spawned = [...this.#state.spawned.filter((existing) => existing.pid !== record.pid), record];
    this.#save();
  }

  removeSpawn(pid: number): void {
    if (!this.#state.spawned.some((record) => record.pid === pid)) return;
    this.#state.spawned = this.#state.spawned.filter((record) => record.pid !== pid);
    this.#save();
  }

  clearSpawns(): void {
    this.#state.spawned = [];
    this.#save();
  }

  #save(): void {
    writeJsonFileAtomic(this.#file, { version: FORMAT_VERSION, ...this.#state });
  }
}

export function dataDirChanges(previous: DataDirValues | null, current: DataDirValues | null): DataDirChange[] {
  if (previous === null || current === null) return [];
  return DATA_DIR_NAMES.filter((name) => (previous[name] ?? null) !== (current[name] ?? null)).map((name) => ({
    name,
    previous: previous[name] ?? null,
    current: current[name] ?? null,
  }));
}

function parseObserved(stored: unknown): ObservedState {
  if (typeof stored !== 'object' || stored === null) throw new Error(`${OBSERVED_FILE} is not an object`);
  const raw = stored as Record<string, unknown>;
  if (raw.version !== FORMAT_VERSION) throw new Error(`${OBSERVED_FILE} has version ${String(raw.version)}`);
  return {
    dataDirsConfirmedAt: typeof raw.dataDirsConfirmedAt === 'string' ? raw.dataDirsConfirmedAt : null,
    lastSeenDataDirs: parseDataDirs(raw.lastSeenDataDirs),
    confirmedPluginDirs: typeof raw.confirmedPluginDirs === 'string' ? raw.confirmedPluginDirs : null,
    spawned: Array.isArray(raw.spawned) ? raw.spawned.filter(isSpawnRecord) : [],
  };
}

function parseDataDirs(value: unknown): DataDirValues | null {
  if (typeof value !== 'object' || value === null) return null;
  const values: DataDirValues = {};
  for (const name of DATA_DIR_NAMES) {
    const entry = (value as Record<string, unknown>)[name];
    if (typeof entry === 'string') values[name] = entry;
  }
  return values;
}

function isSpawnRecord(value: unknown): value is SpawnRecord {
  if (typeof value !== 'object' || value === null) return false;
  const { pid, startedAt, sessionId } = value as Record<string, unknown>;
  return Number.isInteger(pid) && (pid as number) > 1 && typeof startedAt === 'string' && typeof sessionId === 'string';
}
