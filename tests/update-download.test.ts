import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_FETCH_RULES, downloadVerified, fetchSmall, isAllowedUrl, MAX_REDIRECTS, redirectHops, STALL_MS, writeAll, type FetchUrl, type StallTimer } from '../src/main/update/download.ts';

const BODY = Buffer.from('a release zip, in three chunks');
const SHA = createHash('sha512').update(BODY).digest('hex');
const URL = 'https://downloads.example/binnacle.zip';

function serving(body: Uint8Array, status = 200, failAfter: number | null = null): FetchUrl {
  return async () => ({
    status,
    chunks: (async function* () {
      for (let at = 0; at < body.byteLength; at += 10) {
        if (failAfter !== null && at >= failAfter) throw new Error('socket closed');
        yield body.subarray(at, at + 10);
      }
    })(),
  });
}

function redirecting(hops: readonly string[], body: Uint8Array, options: { obeys: boolean } = { obeys: true }) {
  const seen = { hopsReported: [] as string[], chunksPulled: 0 };
  const fetchUrl: FetchUrl = async (_url, _signal, followHop) => {
    for (const hop of hops) {
      seen.hopsReported.push(hop);
      if (!followHop(hop) && options.obeys) throw new Error('the request was stopped');
    }
    return {
      status: 200,
      chunks: (async function* () {
        seen.chunksPulled++;
        yield body;
      })(),
    };
  };
  return { fetchUrl, seen };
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
  const counting: FetchUrl = (url, signal, followHop) => {
    asked++;
    return serving(BODY)(url, signal, followHop);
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
    return { status: 200, chunks: (async function* () { yield BODY.subarray(0, 10); await new Promise(() => undefined); })() };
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
  const recording = (status: number): FetchUrl => async (url, signal, followHop) => {
    signals.push(signal);
    return serving(BODY, status)(url, signal, followHop);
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

test('a redirect hop to another https host is followed and the body is saved; a hop to plain http is refused before any body byte is read, for the manifest and the zip, and leaves no file', async () => {
  const other = 'https://objects.githubusercontent.example/binnacle.zip';
  const followed = redirecting([other], BODY);
  const saved = target();
  assert.deepEqual(await downloadVerified(followed.fetchUrl, URL, saved, { size: BODY.byteLength, sha512: SHA }, () => {}), { kind: 'saved' });
  assert.deepEqual(readFileSync(saved), BODY);
  assert.deepEqual(followed.seen.hopsReported, [other]);

  const plain = 'http://objects.example/binnacle.zip';
  for (const obeys of [true, false]) {
    const zip = redirecting([other, plain], BODY, { obeys });
    const file = target();
    assert.deepEqual(await downloadVerified(zip.fetchUrl, URL, file, { size: BODY.byteLength, sha512: SHA }, () => {}), { kind: 'failed', reason: 'redirected_off_https', detail: plain });
    assert.equal(existsSync(file), false);
    assert.equal(zip.seen.chunksPulled, 0, `zip, adapter obeys: ${obeys}`);
    const manifest = redirecting([plain], BODY, { obeys });
    assert.deepEqual(await fetchSmall(manifest.fetchUrl, URL, 64), { kind: 'failed', reason: 'redirected_off_https', detail: plain });
    assert.equal(manifest.seen.chunksPulled, 0, `manifest, adapter obeys: ${obeys}`);
  }
});

test(`at most ${MAX_REDIRECTS} redirect hops are followed; one more is refused as too many`, async () => {
  const hops = (count: number) => Array.from({ length: count }, (_, at) => `https://hop${at}.example/update.json`);
  assert.equal(MAX_REDIRECTS, 5);
  assert.deepEqual(await fetchSmall(redirecting(hops(MAX_REDIRECTS), BODY).fetchUrl, URL, 64), BODY);
  const tooMany = redirecting(hops(MAX_REDIRECTS + 1), BODY);
  assert.deepEqual(await fetchSmall(tooMany.fetchUrl, URL, 64), { kind: 'failed', reason: 'too_many_redirects', detail: `more than 5 redirects, the next to https://hop5.example/update.json` });
  assert.equal(tooMany.seen.chunksPulled, 0);
});

test('a redirect back to a url already visited is refused as a loop, also when it points at the url first asked for', async () => {
  const back = redirecting(['https://a.example/x', 'https://b.example/x', 'https://a.example/x'], BODY);
  assert.deepEqual(await fetchSmall(back.fetchUrl, URL, 64), { kind: 'failed', reason: 'redirect_loop', detail: 'https://a.example/x' });
  assert.deepEqual(back.seen.hopsReported, ['https://a.example/x', 'https://b.example/x', 'https://a.example/x']);
  assert.equal(back.seen.chunksPulled, 0);
  assert.deepEqual(await fetchSmall(redirecting([URL], BODY).fetchUrl, URL, 64), { kind: 'failed', reason: 'redirect_loop', detail: URL });
});

test('the smoke loopback override lets hops between 127.0.0.1 ports through, and nothing else; without it a hop to 127.0.0.1 over http is refused', async () => {
  const loopback = { ...DEFAULT_FETCH_RULES, allowLoopbackHttp: true };
  const feed = 'http://127.0.0.1:8765/releases/latest/download/update.json';
  const asset = 'http://127.0.0.1:8766/assets/update.json';
  assert.deepEqual(await fetchSmall(redirecting([asset], BODY).fetchUrl, feed, 64, loopback), BODY);
  assert.deepEqual(await fetchSmall(redirecting(['https://objects.example/update.json'], BODY).fetchUrl, feed, 64, loopback), BODY);
  for (const hop of ['http://localhost:8766/update.json', 'http://127.0.0.1:8766@evil.example/update.json', 'http://example.com/update.json']) {
    assert.deepEqual(await fetchSmall(redirecting([hop], BODY).fetchUrl, feed, 64, loopback), { kind: 'failed', reason: 'redirected_off_https', detail: hop }, hop);
  }
  assert.deepEqual(await fetchSmall(redirecting([asset], BODY).fetchUrl, URL, 64), { kind: 'failed', reason: 'redirected_off_https', detail: asset });
});

test('a response is taken only after every hop it followed passed; once a hop is refused no later hop is followed, and the signed hash still decides what is kept', async () => {
  const hops = redirectHops(URL, false);
  assert.equal(hops.follow('https://objects.example/a'), true);
  assert.equal(hops.refusal(), null);
  assert.equal(hops.follow('http://objects.example/b'), false);
  assert.equal(hops.follow('https://objects.example/c'), false);
  assert.deepEqual(hops.refusal(), { kind: 'failed', reason: 'redirected_off_https', detail: 'http://objects.example/b' });

  const noRedirect = redirecting([], BODY);
  assert.deepEqual(await fetchSmall(noRedirect.fetchUrl, URL, 64), BODY);
  const wrong = target();
  assert.deepEqual((await downloadVerified(redirecting(['https://objects.example/binnacle.zip'], BODY).fetchUrl, URL, wrong, { size: BODY.byteLength, sha512: '0'.repeat(128) }, () => {})).kind, 'failed');
  assert.equal(existsSync(wrong), false);
});
