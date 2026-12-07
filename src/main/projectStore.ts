import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from './jsonFile.ts';

export const PROJECTS_FILE = 'projects.json';
const FORMAT_VERSION = 1;

export type LoadedRoots = { ok: true; roots: string[] } | { ok: false; error: string };

export class ProjectStore {
  readonly #file: string;

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, PROJECTS_FILE);
  }

  get file(): string {
    return this.#file;
  }

  load(): LoadedRoots {
    let stored: unknown;
    try {
      stored = readJsonFile(this.#file);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (stored === undefined) return { ok: true, roots: [] };
    const roots = parseProjectRoots(stored);
    return roots === null ? { ok: false, error: `${PROJECTS_FILE} has an unexpected shape` } : { ok: true, roots };
  }

  save(roots: readonly string[]): void {
    writeJsonFileAtomic(this.#file, { version: FORMAT_VERSION, projects: roots.map((root) => ({ root })) });
  }
}

export function parseProjectRoots(stored: unknown): string[] | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { version, projects } = stored as Record<string, unknown>;
  if (version !== FORMAT_VERSION || !Array.isArray(projects)) return null;
  const roots: string[] = [];
  for (const entry of projects) {
    const root = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>).root : undefined;
    if (typeof root !== 'string' || !path.isAbsolute(root) || Object.keys(entry as object).length !== 1) return null;
    roots.push(root);
  }
  return [...new Set(roots)];
}
