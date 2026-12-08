import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newReleaseKey } from './manifestFile.ts';

const keyFile = process.argv[2] ?? path.join(os.homedir(), '.config', 'binnacle-release', 'release-key.pem');
const key = newReleaseKey();
mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
writeFileSync(keyFile, key.privateKeyPem, { mode: 0o600, flag: 'wx' });
process.stdout.write(`Private key written to ${keyFile} (keep it out of the repository and back it up).\nPublic key for RELEASE_KEYS in src/main/update/releaseKeys.ts:\n${key.publicKeyText}\n`);
