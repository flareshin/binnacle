import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { MAX_ARTIFACT_IMAGE_BYTES, MAX_ARTIFACT_TEXT_BYTES, type ArtifactContent, type ArtifactTextFormat, type ArtifactType } from '../shared/artifacts.ts';

const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const NUL_BYTE = 0x00;
const ASAR_FOLDER = /\.asar$/i;

export const ARTIFACT_REFUSALS = {
  symlink: 'The path goes through a symbolic link, so binnacle does not follow it.',
  outside: 'The file is outside the worktree.',
  notRegular: 'This is not a regular file.',
  hardLinked: 'The file has more than one hard link, so it may be a file from outside the worktree.',
  changed: 'The file changed while it was being opened; refresh the list.',
  gone: 'The file is no longer there; refresh the list.',
  binary: 'The file holds NUL bytes, so it is binary and not shown as text.',
  imageTooLarge: 'The image is larger than 5 MB; binnacle shows images up to 5 MB.',
  asarPath: 'binnacle does not read a path with a folder whose name ends in .asar.',
} as const;

interface ImageKind {
  mime: string;
  label: string;
  matches: (head: Buffer) => boolean;
}

const PNG: ImageKind = { mime: 'image/png', label: 'PNG', matches: (head) => head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) };
const JPEG: ImageKind = { mime: 'image/jpeg', label: 'JPEG', matches: (head) => head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) };
const GIF: ImageKind = { mime: 'image/gif', label: 'GIF', matches: (head) => ['GIF87a', 'GIF89a'].includes(head.subarray(0, 6).toString('latin1')) };
const WEBP: ImageKind = { mime: 'image/webp', label: 'WebP', matches: (head) => head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP' };

const IMAGE_KINDS: Readonly<Record<string, ImageKind>> = { '.png': PNG, '.jpg': JPEG, '.jpeg': JPEG, '.gif': GIF, '.webp': WEBP };

export async function readArtifactFile(worktreeRoot: string, name: string, type: ArtifactType): Promise<ArtifactContent> {
  const parts = name.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return refused(ARTIFACT_REFUSALS.outside);
  if (parts.slice(0, -1).some((part) => ASAR_FOLDER.test(part))) return refused(ARTIFACT_REFUSALS.asarPath);
  let root: string;
  try {
    root = await realpath(worktreeRoot);
  } catch (error) {
    return { kind: 'failed', error: `The worktree folder could not be read (${errorCode(error)})` };
  }
  const file = path.join(root, ...parts);
  const walked = await walkWithoutLinks(root, parts);
  if (walked !== null) return walked;

  let handle: FileHandle;
  try {
    handle = await open(file, OPEN_FLAGS);
  } catch (error) {
    return openFailure(error);
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) return refused(ARTIFACT_REFUSALS.notRegular);
    if (opened.nlink !== 1) return refused(ARTIFACT_REFUSALS.hardLinked);
    const rewalked = await walkWithoutLinks(root, parts);
    if (rewalked !== null) return rewalked;
    const atPath = await lstat(file);
    if (atPath.dev !== opened.dev || atPath.ino !== opened.ino) return refused(ARTIFACT_REFUSALS.changed);
    if (!isInside(root, await realpath(file))) return refused(ARTIFACT_REFUSALS.outside);
    return type === 'image' ? await imageContent(handle, opened.size, path.extname(name).toLowerCase()) : await textContent(handle, opened.size, type);
  } catch (error) {
    return openFailure(error);
  } finally {
    await handle.close();
  }
}

async function walkWithoutLinks(root: string, parts: readonly string[]): Promise<ArtifactContent | null> {
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      return openFailure(error);
    }
    if (stats.isSymbolicLink()) return refused(ARTIFACT_REFUSALS.symlink);
    const isLast = index === parts.length - 1;
    if (!isLast && !stats.isDirectory()) return refused(ARTIFACT_REFUSALS.notRegular);
  }
  return null;
}

async function textContent(handle: FileHandle, size: number, format: ArtifactTextFormat): Promise<ArtifactContent> {
  const bytes = await readAtMost(handle, MAX_ARTIFACT_TEXT_BYTES);
  if (bytes.includes(NUL_BYTE)) return refused(ARTIFACT_REFUSALS.binary);
  const cut = size > MAX_ARTIFACT_TEXT_BYTES || (bytes.length === MAX_ARTIFACT_TEXT_BYTES && (await handle.stat()).size > MAX_ARTIFACT_TEXT_BYTES);
  const shown = cut ? bytes.subarray(0, wholeCharactersEnd(bytes)) : bytes;
  return { kind: 'text', format, text: new TextDecoder('utf-8').decode(shown), cut };
}

async function imageContent(handle: FileHandle, size: number, extension: string): Promise<ArtifactContent> {
  const kind = IMAGE_KINDS[extension];
  if (kind === undefined) return { kind: 'failed', error: `No image check for ${extension}` };
  if (size > MAX_ARTIFACT_IMAGE_BYTES) return refused(ARTIFACT_REFUSALS.imageTooLarge);
  const bytes = await readAtMost(handle, MAX_ARTIFACT_IMAGE_BYTES + 1);
  if (bytes.length > MAX_ARTIFACT_IMAGE_BYTES) return refused(ARTIFACT_REFUSALS.imageTooLarge);
  if (!kind.matches(bytes)) return refused(`The file's bytes are not a ${kind.label} image, though its name ends in ${extension}.`);
  return { kind: 'image', mime: kind.mime, dataUrl: `data:${kind.mime};base64,${bytes.toString('base64')}` };
}

async function readAtMost(handle: FileHandle, limit: number): Promise<Buffer> {
  const buffer = Buffer.alloc(limit);
  let filled = 0;
  while (filled < limit) {
    const { bytesRead } = await handle.read(buffer, filled, limit - filled, filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

const CONTINUATION_MASK = 0xc0;
const CONTINUATION_BITS = 0x80;
const MAX_UTF8_SEQUENCE = 4;

function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xf0) return 4;
  if (lead >= 0xe0) return 3;
  if (lead >= 0xc0) return 2;
  return 1;
}

export function wholeCharactersEnd(bytes: Buffer): number {
  for (let back = 1; back <= Math.min(MAX_UTF8_SEQUENCE, bytes.length); back++) {
    const byte = bytes[bytes.length - back]!;
    if ((byte & CONTINUATION_MASK) === CONTINUATION_BITS) continue;
    return sequenceLength(byte) > back ? bytes.length - back : bytes.length;
  }
  return bytes.length;
}

function isInside(root: string, real: string): boolean {
  return real.startsWith(`${root}${path.sep}`);
}

function refused(reason: string): ArtifactContent {
  return { kind: 'refused', reason };
}

function openFailure(error: unknown): ArtifactContent {
  const code = errorCode(error);
  if (code === 'ELOOP') return refused(ARTIFACT_REFUSALS.symlink);
  if (code === 'ENOENT') return refused(ARTIFACT_REFUSALS.gone);
  if (code === 'ENOTDIR') return refused(ARTIFACT_REFUSALS.notRegular);
  return { kind: 'failed', error: `The file could not be read (${code})` };
}

function errorCode(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : String(error);
}
