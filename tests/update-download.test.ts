import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { downloadVerified, fetchSmall, type FetchUrl } from '../src/main/update/download.ts';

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
