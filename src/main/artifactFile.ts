import { constants, type Stats } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { MAX_ARTIFACT_IMAGE_BYTES, MAX_ARTIFACT_IMAGE_PIXELS, MAX_ARTIFACT_TEXT_BYTES, MAX_RENDERED_SOURCE_BYTES, type ArtifactContent, type ArtifactTextFormat, type ArtifactType } from '../shared/artifacts.ts';

const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const NUL_BYTE = 0x00;
const ASAR_FOLDER = /\.asar$/i;
const PIXELS_PER_MEGAPIXEL = 1_000_000;
const JPEG_FRAME_MARKERS: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const JPEG_STANDALONE_MARKERS: ReadonlySet<number> = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]);
const JPEG_FILL = 0xff;
const JPEG_SCAN_OR_END: ReadonlySet<number> = new Set([0xd9, 0xda]);
const WEBP_LOSSLESS_SIGNATURE = 0x2f;
const FOURTEEN_BITS = 0x3fff;

export const ARTIFACT_REFUSALS = {
  symlink: 'The path goes through a symbolic link, so binnacle does not follow it.',
  outside: 'The file is outside the worktree.',
  notRegular: 'This is not a regular file.',
  hardLinked: 'The file has more than one hard link, so it may be a file from outside the worktree.',
  changed: 'The file changed while it was being opened; refresh the list.',
  gone: 'The file is no longer there; refresh the list.',
  binary: 'The file holds NUL bytes, so it is binary and not shown as text.',
  imageTooLarge: 'The image is larger than 5 MB; binnacle shows images up to 5 MB.',
  imageSizeUnknown: 'The image size could not be read from its header, so binnacle does not show it.',
  asarPath: 'binnacle does not read a path with a folder whose name ends in .asar.',
  renderTooLarge: 'The file is larger than 4 MB; binnacle renders HTML and SVG files up to 4 MB.',
} as const;

interface ImageSize {
  width: number;
  height: number;
}

interface ImageKind {
  mime: string;
  label: string;
  matches: (head: Buffer) => boolean;
  size: (bytes: Buffer) => ImageSize | null;
}

const PNG: ImageKind = { mime: 'image/png', label: 'PNG', matches: (head) => head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), size: pngSize };
const JPEG: ImageKind = { mime: 'image/jpeg', label: 'JPEG', matches: (head) => head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), size: jpegSize };
const GIF: ImageKind = { mime: 'image/gif', label: 'GIF', matches: (head) => ['GIF87a', 'GIF89a'].includes(head.subarray(0, 6).toString('latin1')), size: gifSize };
const WEBP: ImageKind = { mime: 'image/webp', label: 'WebP', matches: (head) => head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP', size: webpSize };

const IMAGE_KINDS: Readonly<Record<string, ImageKind>> = { '.png': PNG, '.jpg': JPEG, '.jpeg': JPEG, '.gif': GIF, '.webp': WEBP };

export type ReadRefusal = { kind: 'refused'; reason: string } | { kind: 'failed'; error: string };
export type RenderSource = { kind: 'source'; text: string; stamp: string };

export function readArtifactFile(worktreeRoot: string, name: string, type: ArtifactType): Promise<ArtifactContent> {
  return withCheckedFile(worktreeRoot, name, (handle, opened) =>
    type === 'image' ? imageContent(handle, opened.size, path.extname(name).toLowerCase()) : textContent(handle, opened, type),
  );
}

export function readRenderSource(worktreeRoot: string, name: string): Promise<RenderSource | ReadRefusal> {
  return readWholeText(worktreeRoot, name, { maxBytes: MAX_RENDERED_SOURCE_BYTES, tooLarge: ARTIFACT_REFUSALS.renderTooLarge });
}

export interface WholeTextLimit {
  maxBytes: number;
  tooLarge: string;
}

export function readWholeText(worktreeRoot: string, name: string, limit: WholeTextLimit): Promise<RenderSource | ReadRefusal> {
  return withCheckedFile(worktreeRoot, name, (handle, opened) => wholeTextContent(handle, opened, limit));
}

async function withCheckedFile<T>(worktreeRoot: string, name: string, read: (handle: FileHandle, opened: Stats) => Promise<T>): Promise<T | ReadRefusal> {
  if (hasDotOrEmptyPart(name)) return refused(ARTIFACT_REFUSALS.outside);
  const parts = name.split('/');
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
    if (atPath.nlink !== 1) return refused(ARTIFACT_REFUSALS.hardLinked);
    if (!isInside(root, await realpath(file))) return refused(ARTIFACT_REFUSALS.outside);
    return await read(handle, opened);
  } catch (error) {
    return openFailure(error);
  } finally {
    await handle.close();
  }
}

export function hasDotOrEmptyPart(name: string): boolean {
  return name.split('/').some((part) => part === '' || part === '.' || part === '..');
}

async function walkWithoutLinks(root: string, parts: readonly string[]): Promise<ReadRefusal | null> {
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

async function textContent(handle: FileHandle, opened: Stats, format: ArtifactTextFormat): Promise<ArtifactContent> {
  const bytes = await readAtMost(handle, MAX_ARTIFACT_TEXT_BYTES);
  if (bytes.includes(NUL_BYTE)) return refused(ARTIFACT_REFUSALS.binary);
  const cut = opened.size > MAX_ARTIFACT_TEXT_BYTES || (bytes.length === MAX_ARTIFACT_TEXT_BYTES && (await handle.stat()).size > MAX_ARTIFACT_TEXT_BYTES);
  const shown = cut ? bytes.subarray(0, wholeCharactersEnd(bytes)) : bytes;
  if (await changedWhileRead(handle, opened)) return refused(ARTIFACT_REFUSALS.changed);
  return { kind: 'text', format, text: decodeArtifactText(shown), cut, stamp: fileStamp(opened) };
}

async function wholeTextContent(handle: FileHandle, opened: Stats, limit: WholeTextLimit): Promise<RenderSource | ReadRefusal> {
  if (opened.size > limit.maxBytes) return refused(limit.tooLarge);
  const bytes = await readAtMost(handle, limit.maxBytes + 1);
  if (bytes.length > limit.maxBytes) return refused(limit.tooLarge);
  if (bytes.includes(NUL_BYTE)) return refused(ARTIFACT_REFUSALS.binary);
  if (await changedWhileRead(handle, opened)) return refused(ARTIFACT_REFUSALS.changed);
  return { kind: 'source', text: decodeArtifactText(bytes), stamp: fileStamp(opened) };
}

async function changedWhileRead(handle: FileHandle, opened: Stats): Promise<boolean> {
  return fileStamp(await handle.stat()) !== fileStamp(opened);
}

export function decodeArtifactText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

export function fileStamp(opened: Pick<Stats, 'ino' | 'size' | 'mtimeMs' | 'ctimeMs'>): string {
  return [opened.ino, opened.size, opened.mtimeMs, opened.ctimeMs].join(':');
}

async function imageContent(handle: FileHandle, size: number, extension: string): Promise<ArtifactContent> {
  const kind = IMAGE_KINDS[extension];
  if (kind === undefined) return { kind: 'failed', error: `No image check for ${extension}` };
  if (size > MAX_ARTIFACT_IMAGE_BYTES) return refused(ARTIFACT_REFUSALS.imageTooLarge);
  const bytes = await readAtMost(handle, MAX_ARTIFACT_IMAGE_BYTES + 1);
  if (bytes.length > MAX_ARTIFACT_IMAGE_BYTES) return refused(ARTIFACT_REFUSALS.imageTooLarge);
  if (!kind.matches(bytes)) return refused(`The file's bytes are not a ${kind.label} image, though its name ends in ${extension}.`);
  const dimensions = kind.size(bytes);
  if (dimensions === null) return refused(ARTIFACT_REFUSALS.imageSizeUnknown);
  if (dimensions.width * dimensions.height > MAX_ARTIFACT_IMAGE_PIXELS) return refused(`The image is ${dimensions.width} × ${dimensions.height} pixels; binnacle shows images up to ${MAX_ARTIFACT_IMAGE_PIXELS / PIXELS_PER_MEGAPIXEL} megapixels.`);
  return { kind: 'image', mime: kind.mime, dataUrl: `data:${kind.mime};base64,${bytes.toString('base64')}` };
}

function pngSize(bytes: Buffer): ImageSize | null {
  if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gifSize(bytes: Buffer): ImageSize | null {
  if (bytes.length < 10) return null;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function webpSize(bytes: Buffer): ImageSize | null {
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8X':
      if (bytes.length < 30) return null;
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    case 'VP8L': {
      if (bytes.length < 25 || bytes[20] !== WEBP_LOSSLESS_SIGNATURE) return null;
      const bits = bytes.readUInt32LE(21);
      return { width: (bits & FOURTEEN_BITS) + 1, height: ((bits >>> 14) & FOURTEEN_BITS) + 1 };
    }
    case 'VP8 ':
      if (bytes.length < 30 || !bytes.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))) return null;
      return { width: bytes.readUInt16LE(26) & FOURTEEN_BITS, height: bytes.readUInt16LE(28) & FOURTEEN_BITS };
    default:
      return null;
  }
}

function jpegSize(bytes: Buffer): ImageSize | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== JPEG_FILL) return null;
    const marker = bytes[offset + 1]!;
    if (marker === JPEG_FILL) {
      offset++;
      continue;
    }
    if (JPEG_SCAN_OR_END.has(marker)) return null;
    if (JPEG_STANDALONE_MARKERS.has(marker)) {
      offset += 2;
      continue;
    }
    if (JPEG_FRAME_MARKERS.has(marker)) return offset + 9 <= bytes.length ? { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) } : null;
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

export async function readAtMost(handle: FileHandle, limit: number): Promise<Buffer> {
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

function refused(reason: string): ReadRefusal {
  return { kind: 'refused', reason };
}

function openFailure(error: unknown): ReadRefusal {
  const code = errorCode(error);
  if (code === 'ELOOP') return refused(ARTIFACT_REFUSALS.symlink);
  if (code === 'ENOENT') return refused(ARTIFACT_REFUSALS.gone);
  if (code === 'ENOTDIR') return refused(ARTIFACT_REFUSALS.notRegular);
  return { kind: 'failed', error: `The file could not be read (${code})` };
}

function errorCode(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : String(error);
}
