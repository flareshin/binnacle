import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipNameFor } from '../../src/main/update/manifest.ts';
import { RELEASE_KEYS } from '../../src/main/update/releaseKeys.ts';
import { checkedRelease } from './manifestFile.ts';

const USAGE = 'usage: node scripts/release/make-manifest.ts <dist dir> <notes file> [private key file]';
const [distDir, notesFile, keyArg] = process.argv.slice(2);
if (distDir === undefined || notesFile === undefined) {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}
const builder = JSON.parse(readFileSync('electron-builder.json', 'utf8')) as { appId: string };
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const arch = 'arm64';
const zip = readFileSync(path.join(distDir, zipNameFor(version, arch)));
const keyFile = keyArg ?? path.join(os.homedir(), '.config', 'binnacle-release', 'release-key.pem');
const checked = checkedRelease({ bundleId: builder.appId, version, arch, notes: readFileSync(notesFile, 'utf8').trim(), zip }, readFileSync(keyFile, 'utf8'), RELEASE_KEYS);
if (checked.kind === 'refused') {
  process.stderr.write(`Not written: ${checked.message}\n`);
  process.exit(1);
}
const { signed } = checked;
writeFileSync(path.join(distDir, 'update.json'), signed.manifest);
writeFileSync(path.join(distDir, 'update.json.sig'), `${signed.signature}\n`);
process.stdout.write(`update.json and update.json.sig written to ${distDir} for ${version} (${zip.byteLength} bytes).\n`);
