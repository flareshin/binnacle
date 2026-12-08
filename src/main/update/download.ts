import { createHash } from 'node:crypto';
import { open, rm, type FileHandle } from 'node:fs/promises';

export interface FetchedBody {
  status: number;
  chunks: AsyncIterable<Uint8Array>;
}

export type FollowHop = (to: string) => boolean;

export type FetchUrl = (url: string, signal: AbortSignal, followHop: FollowHop) => Promise<FetchedBody>;

export type DownloadFailure =
  | 'not_https'
  | 'redirected_off_https'
  | 'redirect_loop'
  | 'too_many_redirects'
  | 'http_status'
  | 'too_large'
  | 'too_small'
  | 'hash_mismatch'
  | 'network'
  | 'stalled';

export type DownloadResult = { kind: 'saved' } | { kind: 'failed'; reason: DownloadFailure; detail: string };

export interface ExpectedFile {
  size: number;
  sha512: string;
}

export interface StallTimer {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

export interface FetchRules {
  allowLoopbackHttp: boolean;
  timer: StallTimer;
}

export const STALL_MS = 60 * 1000;
export const MAX_REDIRECTS = 5;
const HTTP_OK = 200;
const LOOPBACK_HOST = '127.0.0.1';
const SYSTEM_TIMER: StallTimer = { set: (run, delayMs) => setTimeout(run, delayMs), clear: (handle) => clearTimeout(handle as NodeJS.Timeout) };
export const DEFAULT_FETCH_RULES: FetchRules = { allowLoopbackHttp: false, timer: SYSTEM_TIMER };

class Stalled extends Error {}

export async function fetchSmall(fetchUrl: FetchUrl, url: string, maxBytes: number, rules: FetchRules = DEFAULT_FETCH_RULES): Promise<Uint8Array | DownloadResult> {
  const abort = new AbortController();
  try {
    const opened = await openAllowed(fetchUrl, url, rules, abort);
    if ('kind' in opened) return opened;
    const parts: Uint8Array[] = [];
    let received = 0;
    try {
      for await (const chunk of watched(opened.chunks, rules.timer, abort)) {
        received += chunk.byteLength;
        if (received > maxBytes) return failed('too_large', `more than ${maxBytes} bytes`);
        parts.push(chunk);
      }
    } catch (error) {
      return failedRead(error);
    }
    return Buffer.concat(parts);
  } finally {
    abort.abort();
  }
}

export async function downloadVerified(
  fetchUrl: FetchUrl,
  url: string,
  file: string,
  expected: ExpectedFile,
  onProgress: (receivedBytes: number) => void,
  rules: FetchRules = DEFAULT_FETCH_RULES,
): Promise<DownloadResult> {
  const abort = new AbortController();
  try {
    const opened = await openAllowed(fetchUrl, url, rules, abort);
    if ('kind' in opened) return opened;
    const result = await writeVerified(watched(opened.chunks, rules.timer, abort), file, expected, onProgress);
    if (result.kind === 'failed') await rm(file, { force: true });
    return result;
  } finally {
    abort.abort();
  }
}

async function writeVerified(chunks: AsyncIterable<Uint8Array>, file: string, expected: ExpectedFile, onProgress: (receivedBytes: number) => void): Promise<DownloadResult> {
  const hash = createHash('sha512');
  const handle = await open(file, 'wx', 0o600);
  let received = 0;
  try {
    for await (const chunk of chunks) {
      received += chunk.byteLength;
      if (received > expected.size) return failed('too_large', `more than the signed ${expected.size} bytes`);
      hash.update(chunk);
      await writeAll(handle, chunk);
      onProgress(received);
    }
  } catch (error) {
    return failedRead(error);
  } finally {
    await handle.close();
  }
  if (received < expected.size) return failed('too_small', `${received} of ${expected.size} bytes`);
  if (hash.digest('hex') !== expected.sha512) return failed('hash_mismatch', 'the file is not the one the release signed');
  return { kind: 'saved' };
}

export async function writeAll(handle: Pick<FileHandle, 'write'>, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    offset += bytesWritten;
  }
}

export function isAllowedUrl(url: string, allowLoopbackHttp: boolean): boolean {
  if (url.startsWith('https://')) return true;
  if (!allowLoopbackHttp || !url.startsWith(`http://${LOOPBACK_HOST}:`)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && parsed.hostname === LOOPBACK_HOST && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

export interface RedirectHops {
  follow: FollowHop;
  refusal(): DownloadResult | null;
}

export function redirectHops(start: string, allowLoopbackHttp: boolean): RedirectHops {
  const visited = new Set([start]);
  let refusal: DownloadResult | null = null;
  return {
    follow: (to) => {
      refusal ??= hopRefusal(to, visited, allowLoopbackHttp);
      visited.add(to);
      return refusal === null;
    },
    refusal: () => refusal,
  };
}

function hopRefusal(to: string, visited: ReadonlySet<string>, allowLoopbackHttp: boolean): DownloadResult | null {
  if (!isAllowedUrl(to, allowLoopbackHttp)) return failed('redirected_off_https', to);
  if (visited.has(to)) return failed('redirect_loop', to);
  const hopsFollowed = visited.size - 1;
  if (hopsFollowed >= MAX_REDIRECTS) return failed('too_many_redirects', `more than ${MAX_REDIRECTS} redirects, the next to ${to}`);
  return null;
}

async function openAllowed(fetchUrl: FetchUrl, url: string, rules: FetchRules, abort: AbortController): Promise<FetchedBody | DownloadResult> {
  if (!isAllowedUrl(url, rules.allowLoopbackHttp)) return failed('not_https', url);
  const hops = redirectHops(url, rules.allowLoopbackHttp);
  let fetched: FetchedBody;
  try {
    fetched = await withinStall(fetchUrl(url, abort.signal, hops.follow), rules.timer, abort);
  } catch (error) {
    return hops.refusal() ?? failedRead(error);
  }
  const refused = hops.refusal();
  if (refused !== null) return refused;
  return fetched.status === HTTP_OK ? fetched : failed('http_status', String(fetched.status));
}

async function* watched(chunks: AsyncIterable<Uint8Array>, timer: StallTimer, abort: AbortController): AsyncGenerator<Uint8Array> {
  const iterator = chunks[Symbol.asyncIterator]();
  let finished = false;
  try {
    for (;;) {
      const next = await withinStall(iterator.next(), timer, abort);
      if (next.done) {
        finished = true;
        return;
      }
      yield next.value;
    }
  } finally {
    if (!finished) {
      abort.abort();
      void iterator.return?.()?.catch(() => undefined);
    }
  }
}

function withinStall<T>(pending: Promise<T>, timer: StallTimer, abort: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = timer.set(() => {
      abort.abort();
      reject(new Stalled());
    }, STALL_MS);
    pending.then(
      (value) => {
        timer.clear(handle);
        resolve(value);
      },
      (error: unknown) => {
        timer.clear(handle);
        reject(error);
      },
    );
  });
}

function failedRead(error: unknown): DownloadResult {
  if (error instanceof Stalled) return failed('stalled', `no data for ${STALL_MS / 1000} s`);
  return failed('network', messageOf(error));
}

function failed(reason: DownloadFailure, detail: string): DownloadResult {
  return { kind: 'failed', reason, detail };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
