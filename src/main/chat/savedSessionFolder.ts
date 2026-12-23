import { access, constants, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isSessionId } from '../ipcArgs.ts';

const MAX_FOLDER_NAME_CHARS = 200;
const TRANSCRIPT_EXTENSION = '.jsonl';

export async function requireReadableSessions(configDir: string, cwd: string, exceptIds: ReadonlySet<string>): Promise<void> {
  const projectsDir = path.join(configDir, 'projects');
  for (const folder of await sessionFolders(projectsDir, cwd)) {
    const names = await namesIn(path.join(projectsDir, folder));
    const sessionIds = names.filter((name) => name.endsWith(TRANSCRIPT_EXTENSION)).map((name) => path.basename(name, TRANSCRIPT_EXTENSION)).filter(isSessionId);
    const checked = sessionIds.filter((sessionId) => !exceptIds.has(sessionId));
    await Promise.all(checked.map((sessionId) => requireReadableUnlessMissing(transcriptIn(path.join(projectsDir, folder), sessionId))));
  }
}

export async function requireReadableSession(configDir: string, cwd: string, sessionId: string): Promise<void> {
  const projectsDir = path.join(configDir, 'projects');
  for (const folder of await sessionFolders(projectsDir, cwd)) {
    await requireReadableUnlessMissing(transcriptIn(path.join(projectsDir, folder), sessionId));
  }
}

async function sessionFolders(projectsDir: string, cwd: string): Promise<string[]> {
  const realCwd = await realpath(cwd).catch(() => cwd);
  const name = realCwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-');
  if (name.length <= MAX_FOLDER_NAME_CHARS) return [name];
  const shortened = `${name.slice(0, MAX_FOLDER_NAME_CHARS)}-`;
  return (await namesIn(projectsDir)).filter((folder) => folder.startsWith(shortened));
}

function transcriptIn(folder: string, sessionId: string): string {
  return path.join(folder, `${sessionId}${TRANSCRIPT_EXTENSION}`);
}

async function requireReadableUnlessMissing(file: string): Promise<void> {
  try {
    await access(file, constants.R_OK);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
