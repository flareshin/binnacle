#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { dmgbuildArchOf, dmgbuildDownloadOf, runDmgbuildWithHiddenFilesBelowWindow, type DmgbuildDownload } from './dmgSettings.ts';

const require = createRequire(import.meta.url);
const { CUSTOM_DMGBUILD_PATH: _thisScript, ...builderEnv } = process.env;

const parked = await runDmgbuildWithHiddenFilesBelowWindow(process.argv.slice(2), {
  readText: (file) => readFileSync(file, 'utf8'),
  writeText: (file, text) => writeFileSync(file, text),
  dmgbuildFile: async () => {
    const builderSource = readFileSync(require.resolve('dmg-builder/out/dmgUtil.js'), 'utf8');
    const { downloadBuilderToolset } = require('app-builder-lib/out/util/electronGet') as { downloadBuilderToolset(download: DmgbuildDownload): Promise<string> };
    return path.resolve(await downloadBuilderToolset(dmgbuildDownloadOf(builderSource, dmgbuildArchOf(process.arch))), 'dmgbuild');
  },
  run: (file, args) => spawnSync(file, args, { stdio: 'inherit', env: builderEnv }).status,
});
if (parked.message !== undefined) process.stderr.write(`${parked.message}\n`);
process.exit(parked.status);
