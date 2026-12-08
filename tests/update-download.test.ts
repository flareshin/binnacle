import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_FETCH_RULES, downloadVerified, fetchSmall, isAllowedUrl, STALL_MS, writeAll, type FetchUrl, type StallTimer } from '../src/main/update/download.ts';

const BODY = Buffer.from('a release zip, in three chunks');
const SHA = createHash('sha512').update(BODY).digest('hex');
const URL = 'https://downloads.example/binnacle.zip';

function serving(body: Uint8Array, status = 200, failAfter: number | null = null, finalUrl: string | null = null): FetchUrl {
  return async (url) => ({
    status,
    url: finalUrl ?? url,
    chunks: (async function* () {
      for (let at = 0; at < body.byteLength; at += 10) {
        if (failAfter !== null && at >= failAfter) throw new Error('socket closed');
        yield body.subarray(at, at + 10);
      }
    })(),
  });
}

function target(): string {
  return path.join(mkdtempSync(path.join(os.tmpdir(), 'binnacle-download-')), 'update.zip');
}

test('a download of the signed size and hash is saved, owner-only, and reports its progress', async () => {
  const file = target();
  const progress: number[] = [];
  assert.deepEqual(await downloadVerified(serving(BODY), URL, file, { size: BODY.byteLength, sha512: SHA }, (received) => progress.push(received)), { kind: 'saved' });
  assert.deepEqual(readFileSync(file), BODY);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(progress, [10, 20, 30]);
});

test('a download that is longer, shorter, different, cut off or refused leaves no file behind', async () => {
  const cases: Array<[string, FetchUrl, { size: number; sha512: string }]> = [
    ['too_large', serving(Buffer.concat([BODY, Buffer.from('x')])), { size: BODY.byteLength, sha512: SHA }],
    ['too_small', serving(BODY.subarray(0, 25)), { size: BODY.byteLength, sha512: SHA }],
    ['hash_mismatch', serving(Buffer.from(BODY.toString().replace('zip', 'zap'))), { size: BODY.byteLength, sha512: SHA }],
    ['network', serving(BODY, 200, 20), { size: BODY.byteLength, sha512: SHA }],
    ['http_status', serving(BODY, 404), { size: BODY.byteLength, sha512: SHA }],
  ];
  for (const [reason, fetchUrl, expected] of cases) {
    const file = target();
    const result = await downloadVerified(fetchUrl, URL, file, expected, () => {});
    assert.equal(result.kind === 'failed' && result.reason, reason);
    assert.equal(existsSync(file), false, reason);
  }
});

test('nothing is fetched over plain http, and a file already at the target is never overwritten', async () => {
  let asked = 0;
  const counting: FetchUrl = (url) => {
    asked++;
    return serving(BODY)(url);
  };
  const file = target();
  const plain = await downloadVerified(counting, 'http://downloads.example/binnacle.zip', file, { size: BODY.byteLength, sha512: SHA }, () => {});
  assert.equal(plain.kind === 'failed' && plain.reason, 'not_https');
  assert.equal(asked, 0);
  writeFileSync(file, 'someone else put this here');
  await assert.rejects(downloadVerified(counting, URL, file, { size: BODY.byteLength, sha512: SHA }, () => {}), /EEXIST/);
  assert.equal(readFileSync(file, 'utf8'), 'someone else put this here');
});

test('a small fetch returns the bytes and stops at its cap', async () => {
  assert.deepEqual(await fetchSmall(serving(BODY), URL, 64), BODY);
  const capped = await fetchSmall(serving(BODY), URL, 29);
  assert.equal('kind' in capped && capped.kind === 'failed' && capped.reason, 'too_large');
  const missing = await fetchSmall(serving(BODY, 404), URL, 64);
  assert.equal('kind' in missing && missing.kind === 'failed' && missing.reason, 'http_status');
});

function fakeStallTimer() {
  const armed = new Map<number, { run: () => void; delayMs: number }>();
  let next = 0;
  const timer: StallTimer = {
    set: (run, delayMs) => {
      armed.set(++next, { run, delayMs });
      return next;
    },
    clear: (handle) => void armed.delete(handle as number),
  };
  return { timer, armed, fire: () => [...armed.values()].forEach((entry) => entry.run()) };
}

const ARMED_WAIT_MS = 5000;

async function armed(stall: ReturnType<typeof fakeStallTimer>, ready: () => boolean = () => true): Promise<void> {
  const started = Date.now();
  while (!(ready() && stall.armed.size > 0) && Date.now() - started < ARMED_WAIT_MS) await new Promise((resolve) => setTimeout(resolve, 1));
}

test('a download that stops sending for 60 s is aborted and leaves no file; every stall timer is cleared on a normal read', async () => {
  const stall = fakeStallTimer();
  let signal: AbortSignal | undefined;
  const hanging: FetchUrl = async (_url, given) => {
    signal = given;
    return { status: 200, url: URL, chunks: (async function* () { yield BODY.subarray(0, 10); await new Promise(() => undefined); })() };
  };
  const file = target();
  let received = 0;
  const pending = downloadVerified(hanging, URL, file, { size: BODY.byteLength, sha512: SHA }, (bytes) => (received = bytes), { allowLoopbackHttp: false, timer: stall.timer });
  await armed(stall, () => received === 10);
  assert.deepEqual([...stall.armed.values()].map((entry) => entry.delayMs), [STALL_MS]);
  assert.equal(STALL_MS, 60_000);
  stall.fire();
  assert.deepEqual(await pending, { kind: 'failed', reason: 'stalled', detail: 'no data for 60 s' });
  assert.equal(signal?.aborted, true);
  assert.equal(existsSync(file), false);

  const quiet = fakeStallTimer();
  const neverAnswers: FetchUrl = () => new Promise(() => undefined);
  const headers = fetchSmall(neverAnswers, URL, 64, { allowLoopbackHttp: false, timer: quiet.timer });
  await armed(quiet);
  quiet.fire();
  assert.deepEqual(await headers, { kind: 'failed', reason: 'stalled', detail: 'no data for 60 s' });

  const clean = fakeStallTimer();
  assert.deepEqual(await fetchSmall(serving(BODY), URL, 64, { allowLoopbackHttp: false, timer: clean.timer }), BODY);
  assert.equal(clean.armed.size, 0);
});

test('a refused status, a finished read and a capped read each abort the request so no body is left open', async () => {
  const signals: AbortSignal[] = [];
  const recording = (status: number): FetchUrl => async (url, signal) => {
    signals.push(signal!);
    return serving(BODY, status)(url);
  };
  await fetchSmall(recording(404), URL, 64);
  await fetchSmall(recording(200), URL, 64);
  await fetchSmall(recording(200), URL, 5);
  await downloadVerified(recording(500), URL, target(), { size: BODY.byteLength, sha512: SHA }, () => {});
  assert.deepEqual(signals.map((signal) => signal.aborted), [true, true, true, true]);
});

test('plain http is refused unless loopback http is allowed, and then only to 127.0.0.1 with a port and no user part', async () => {
  const loopback = 'http://127.0.0.1:8765/releases/latest/download/update.json';
  assert.equal(isAllowedUrl(loopback, false), false);
  assert.equal(isAllowedUrl(loopback, true), true);
  assert.equal(isAllowedUrl('https://github.com/x', false), true);
  for (const url of ['http://127.0.0.1:1@evil.example/x', 'http://127.0.0.1:8765@evil.example/', 'http://localhost:8765/x', 'http://127.0.0.10:8765/x', 'http://example.com/x', 'ftp://127.0.0.1:21/x']) {
    assert.equal(isAllowedUrl(url, true), false, url);
  }
  assert.deepEqual(await fetchSmall(serving(BODY), loopback, 64, { ...DEFAULT_FETCH_RULES, allowLoopbackHttp: true }), BODY);
  const refused = await fetchSmall(serving(BODY), loopback, 64);
  assert.equal('kind' in refused && refused.kind === 'failed' && refused.reason, 'not_https');
});

test('a redirect that ends on plain http is refused with its own reason for the manifest and the zip, and leaves no file; a redirect to another https host is followed', async () => {
  const plain = 'http://objects.example/binnacle.zip';
  const file = target();
  assert.deepEqual(await downloadVerified(serving(BODY, 200, null, plain), URL, file, { size: BODY.byteLength, sha512: SHA }, () => {}), { kind: 'failed', reason: 'redirected_off_https', detail: plain });
  assert.equal(existsSync(file), false);
  assert.deepEqual(await fetchSmall(serving(BODY, 200, null, plain), URL, 64), { kind: 'failed', reason: 'redirected_off_https', detail: plain });
  const loopback = 'http://127.0.0.1:8765/update.json';
  assert.deepEqual(await fetchSmall(serving(BODY, 200, null, loopback), URL, 64), { kind: 'failed', reason: 'redirected_off_https', detail: loopback });
  assert.deepEqual(await fetchSmall(serving(BODY, 200, null, loopback), loopback, 64, { ...DEFAULT_FETCH_RULES, allowLoopbackHttp: true }), BODY);
  const other = target();
  assert.deepEqual(await downloadVerified(serving(BODY, 200, null, 'https://objects.githubusercontent.example/binnacle.zip'), URL, other, { size: BODY.byteLength, sha512: SHA }, () => {}), { kind: 'saved' });
  assert.deepEqual(readFileSync(other), BODY);
});

test('a chunk is written in full even when the file takes it a few bytes at a time', async () => {
  const written: number[] = [];
  const slow = {
    write: async (buffer: Uint8Array, offset: number, length: number) => {
      const bytesWritten = Math.min(3, length);
      written.push(...buffer.subarray(offset, offset + bytesWritten));
      return { bytesWritten, buffer };
    },
  };
  await writeAll(slow as unknown as Parameters<typeof writeAll>[0], BODY);
  assert.deepEqual(Buffer.from(written), BODY);
});

test('a response that reports no final url, as Electron net.fetch does, is read; the signature and the hash still decide what is taken', async () => {
  const unreported: FetchUrl = async () => ({ status: 200, url: null, chunks: (async function* () { yield BODY; })() });
  assert.deepEqual(await fetchSmall(unreported, URL, 64), BODY);
  const file = target();
  assert.deepEqual(await downloadVerified(unreported, URL, file, { size: BODY.byteLength, sha512: SHA }, () => {}), { kind: 'saved' });
  const wrong = target();
  assert.deepEqual((await downloadVerified(unreported, URL, wrong, { size: BODY.byteLength, sha512: '0'.repeat(128) }, () => {})).kind, 'failed');
  assert.equal(existsSync(wrong), false);
});
