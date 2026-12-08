import { createHash } from 'node:crypto';
import { open, rm } from 'node:fs/promises';

export interface FetchedBody {
  status: number;
  chunks: AsyncIterable<Uint8Array>;
}

export type FetchUrl = (url: string) => Promise<FetchedBody>;

export type DownloadFailure = 'not_https' | 'http_status' | 'too_large' | 'too_small' | 'hash_mismatch' | 'network';

export type DownloadResult = { kind: 'saved' } | { kind: 'failed'; reason: DownloadFailure; detail: string };

export interface ExpectedFile {
  size: number;
  sha512: string;
}

const HTTP_OK = 200;

export async function fetchSmall(fetchUrl: FetchUrl, url: string, maxBytes: number): Promise<Uint8Array | DownloadResult> {
  const opened = await openHttps(fetchUrl, url);
  if ('kind' in opened) return opened;
  const parts: Uint8Array[] = [];
  let received = 0;
  try {
    for await (const chunk of opened.chunks) {
      received += chunk.byteLength;
      if (received > maxBytes) return failed('too_large', `more than ${maxBytes} bytes`);
      parts.push(chunk);
    }
  } catch (error) {
    return failed('network', messageOf(error));
  }
  return Buffer.concat(parts);
}

export async function downloadVerified(fetchUrl: FetchUrl, url: string, file: string, expected: ExpectedFile, onProgress: (receivedBytes: number) => void): Promise<DownloadResult> {
  const opened = await openHttps(fetchUrl, url);
  if ('kind' in opened) return opened;
  const result = await writeVerified(opened.chunks, file, expected, onProgress);
  if (result.kind === 'failed') await rm(file, { force: true });
  return result;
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
      await handle.write(chunk);
      onProgress(received);
    }
  } catch (error) {
    return failed('network', messageOf(error));
  } finally {
    await handle.close();
  }
  if (received < expected.size) return failed('too_small', `${received} of ${expected.size} bytes`);
  if (hash.digest('hex') !== expected.sha512) return failed('hash_mismatch', 'the file is not the one the release signed');
  return { kind: 'saved' };
}

async function openHttps(fetchUrl: FetchUrl, url: string): Promise<FetchedBody | DownloadResult> {
  if (!url.startsWith('https://')) return failed('not_https', url);
  let fetched: FetchedBody;
  try {
    fetched = await fetchUrl(url);
  } catch (error) {
    return failed('network', messageOf(error));
  }
  return fetched.status === HTTP_OK ? fetched : failed('http_status', String(fetched.status));
}

function failed(reason: DownloadFailure, detail: string): DownloadResult {
  return { kind: 'failed', reason, detail };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
