import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { artifactFilterText, artifactTypeOf, MAX_LISTED_ARTIFACTS, renderWidth, type ArtifactContent, type ArtifactList, type ArtifactMeta, type ArtifactPicture, type ArtifactType } from '../shared/artifacts.ts';
import { hasUnseenNameChars } from '../shared/singleLine.ts';
import { hasDotOrEmptyPart, readArtifactFile, readRenderSource, type ReadRefusal, type RenderSource } from './artifactFile.ts';
import { RENDER_REFUSALS, renderedKindOf, type ArtifactPainter } from './artifactRender.ts';
import type { GitRunner } from './git.ts';
import { gitFailureText } from './worktreeOps.ts';

export const MAX_STATTED_ARTIFACT_CANDIDATES = 2000;
const NOT_LISTED = 'This file is not in the current list; refresh the list.';
const VANISHED_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);
const ASAR_FOLDER = /\.asar$/i;
const ID_BYTES = 12;

export type ArtifactFileReader = (worktreeRoot: string, name: string, type: ArtifactType) => Promise<ArtifactContent>;
export type RenderSourceReader = (worktreeRoot: string, name: string) => Promise<RenderSource | ReadRefusal>;

export interface ArtifactRendering {
  painter: Pick<ArtifactPainter, 'paint'>;
  readSource?: RenderSourceReader;
}

interface Listed {
  ids: Map<string, string>;
  byId: Map<string, { name: string; type: ArtifactType }>;
}

export function newArtifactId(): string {
  return `f${randomBytes(ID_BYTES).toString('hex')}`;
}

export class ArtifactReader {
  readonly #git: GitRunner;
  readonly #worktreePath: (worktreeId: string) => string | null;
  readonly #readFile: ArtifactFileReader;
  readonly #rendering: ArtifactRendering | null;
  readonly #listed = new Map<string, Listed>();
  readonly #newestList = new Map<string, { filter: string; listed: Promise<ArtifactList> }>();
  readonly #reading = new Map<string, Promise<ArtifactContent>>();
  #lastRead: Promise<unknown> = Promise.resolve();

  constructor(git: GitRunner, worktreePath: (worktreeId: string) => string | null, readFile: ArtifactFileReader = readArtifactFile, rendering: ArtifactRendering | null = null) {
    this.#git = git;
    this.#worktreePath = worktreePath;
    this.#readFile = readFile;
    this.#rendering = rendering;
  }

  list(worktreeId: string, filter = ''): Promise<ArtifactList> {
    const wanted = artifactFilterText(filter);
    const newest = this.#newestList.get(worktreeId);
    if (newest?.filter === wanted) return newest.listed;
    const earlier = newest?.listed.catch(() => undefined) ?? Promise.resolve();
    const run = () => this.#list(worktreeId, wanted);
    const listed: Promise<ArtifactList> = earlier.then(run).finally(() => {
      if (this.#newestList.get(worktreeId)?.listed === listed) this.#newestList.delete(worktreeId);
    });
    this.#newestList.set(worktreeId, { filter: wanted, listed });
    return listed;
  }

  read(worktreeId: string, artifactId: string): Promise<ArtifactContent> {
    const key = `${worktreeId}\0${artifactId}`;
    const shared = this.#reading.get(key);
    if (shared) return shared;
    const started = this.#afterEarlierReads(() => this.#read(worktreeId, artifactId)).finally(() => this.#reading.delete(key));
    this.#reading.set(key, started);
    return started;
  }

  async render(worktreeId: string, artifactId: string, widthHint: number): Promise<ArtifactPicture> {
    const entry = this.#listed.get(worktreeId)?.byId.get(artifactId);
    const worktreePath = this.#worktreePath(worktreeId);
    if (entry === undefined || worktreePath === null) return { kind: 'refused', reason: NOT_LISTED };
    const kind = renderedKindOf(entry.name);
    if (kind === null || this.#rendering === null) return { kind: 'refused', reason: RENDER_REFUSALS.notRendered };
    const readSource = this.#rendering.readSource ?? readRenderSource;
    return this.#rendering.painter.paint(() => readSource(worktreePath, entry.name), kind, renderWidth(widthHint));
  }

  #afterEarlierReads(read: () => Promise<ArtifactContent>): Promise<ArtifactContent> {
    const run = this.#lastRead.then(read, read);
    this.#lastRead = run.catch(() => undefined);
    return run;
  }

  async #read(worktreeId: string, artifactId: string): Promise<ArtifactContent> {
    const entry = this.#listed.get(worktreeId)?.byId.get(artifactId);
    const worktreePath = this.#worktreePath(worktreeId);
    if (entry === undefined || worktreePath === null) return { kind: 'refused', reason: NOT_LISTED };
    return this.#readFile(worktreePath, entry.name, entry.type);
  }

  async #list(worktreeId: string, filter: string): Promise<ArtifactList> {
    const worktreePath = this.#worktreePath(worktreeId);
    if (worktreePath === null) {
      this.#listed.delete(worktreeId);
      return { kind: 'failed', error: 'Unknown worktree' };
    }
    const status = await this.#git('changedFiles', worktreePath);
    if (!status.ok) return { kind: 'failed', error: gitFailureText('git status failed', status) };
    const needle = filter.toLowerCase();
    const candidates = changedPaths(status.stdout).filter((name) => isArtifactName(name) && name.toLowerCase().includes(needle));
    let statted: (ListedFile | null)[];
    try {
      statted = await Promise.all(candidates.slice(0, MAX_STATTED_ARTIFACT_CANDIDATES).map((name) => regularFile(worktreePath, name)));
    } catch (error) {
      return { kind: 'failed', error: `A changed file could not be read: ${error instanceof Error ? error.message : String(error)}` };
    }
    const files = statted.filter((file) => file !== null).sort(newestFirst);
    const shown = files.slice(0, MAX_LISTED_ARTIFACTS);
    const previous = this.#listed.get(worktreeId)?.ids ?? new Map<string, string>();
    const listed: Listed = { ids: new Map(), byId: new Map() };
    const items = shown.map((file): ArtifactMeta => {
      const id = previous.get(file.name) ?? newArtifactId();
      listed.ids.set(file.name, id);
      listed.byId.set(id, { name: file.name, type: file.type });
      return { id, name: file.name, type: file.type, bytes: file.bytes, modifiedAt: new Date(file.modifiedMs).toISOString() };
    });
    this.#listed.set(worktreeId, listed);
    return { kind: 'read', items, more: files.length > shown.length || candidates.length > MAX_STATTED_ARTIFACT_CANDIDATES, filter };
  }
}

export function changedPaths(porcelainZ: string): string[] {
  const fields = porcelainZ.split('\0').filter((field) => field.length > 0);
  const paths: string[] = [];
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index]!.slice(0, 2);
    if (!code.includes('D')) paths.push(fields[index]!.slice(3));
    if (code.includes('R') || code.includes('C')) index++;
  }
  return paths;
}

function isArtifactName(name: string): boolean {
  return artifactTypeOf(name) !== null && !hasDotOrEmptyPart(name) && !hasUnseenNameChars(name) && !name.split('/').slice(0, -1).some((part) => ASAR_FOLDER.test(part));
}

interface ListedFile {
  name: string;
  type: ArtifactType;
  bytes: number;
  modifiedMs: number;
}

async function regularFile(worktreePath: string, name: string): Promise<ListedFile | null> {
  const type = artifactTypeOf(name);
  if (type === null) return null;
  try {
    const stats = await lstat(path.join(worktreePath, name));
    return stats.isFile() ? { name, type, bytes: stats.size, modifiedMs: stats.mtimeMs } : null;
  } catch (error) {
    if (error instanceof Error && 'code' in error && VANISHED_CODES.has(String(error.code))) return null;
    throw error;
  }
}

function newestFirst(left: ListedFile, right: ListedFile): number {
  return right.modifiedMs - left.modifiedMs || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
}
