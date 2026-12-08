import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const REPO = path.resolve(import.meta.dirname, '..');

test('the production build compiles the smoke gate to false even when the smoke flag is set', (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-prod-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  execFileSync('npm', ['run', 'build', '--silent', '--', '--outDir', outDir, '--logLevel', 'error'], {
    cwd: REPO,
    env: { ...process.env, BINNACLE_SMOKE_BUILD: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const bundle = readFileSync(path.join(outDir, 'main', 'index.js'), 'utf8');
  const gate = /SMOKE_PATH_ENABLED = [^;\n]*/.exec(bundle)?.[0];
  assert.equal(gate, 'SMOKE_PATH_ENABLED = !app.isPackaged || false');
  assert.equal(/RUN_SETTING_SOURCES = [^;\n]*/.exec(bundle)?.[0], 'RUN_SETTING_SOURCES = CHAT_SETTING_SOURCES');
  assert.ok(!bundle.includes('smokeSettingSources'));
  assert.ok(!bundle.includes('SETTING_SOURCES_WITHOUT_USER'));
});

test('only a smoke build carries the switch that starts chats without user settings', (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-smoke-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  execFileSync('npx', ['electron-vite', 'build', '--outDir', outDir, '--logLevel', 'error'], {
    cwd: REPO,
    env: { ...process.env, BINNACLE_SMOKE_BUILD: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const bundle = readFileSync(path.join(outDir, 'main', 'index.js'), 'utf8');
  assert.equal(/RUN_SETTING_SOURCES = [^;\n]*/.exec(bundle)?.[0], 'RUN_SETTING_SOURCES = smokeSettingSources(process.env)');
  assert.ok(bundle.includes('SETTING_SOURCES_WITHOUT_USER = ["project", "local"]'));
});

test('the Agent SDK is an exact-pinned runtime dependency loaded from node_modules, and the packaged app leaves out its platform claude', () => {
  const manifest = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  assert.equal(manifest.dependencies['@anthropic-ai/claude-agent-sdk'], '0.3.337');
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { files: string[] };
  assert.ok(builder.files.includes('!node_modules/@anthropic-ai/claude-agent-sdk-*/**'));
  const config = readFileSync(path.join(REPO, 'electron.vite.config.ts'), 'utf8');
  assert.match(config, /external: \['node-pty', '@anthropic-ai\/claude-agent-sdk'\]/);
});

test('packaged fuses: run-as-node, NODE_OPTIONS, inspect and file:// extra privileges are off; asar integrity and asar-only loading are on', () => {
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { electronFuses: Record<string, boolean> };
  assert.deepEqual(builder.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  });
});

test('the keel install and update scripts ship outside the asar next to the library they source, with the third-party notices as the only other extra resource', () => {
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { extraResources: unknown };
  assert.deepEqual(builder.extraResources, [
    { from: 'resources/keel-install.command', to: 'keel-install.command' },
    { from: 'resources/keel-update.command', to: 'keel-update.command' },
    { from: 'resources/keel-setup-lib.sh', to: 'keel-setup-lib.sh' },
    { from: 'THIRD-PARTY-NOTICES.md', to: 'THIRD-PARTY-NOTICES.md' },
  ]);
});

test('the packaged app has its own icon: a whole icns file sits where the builder looks for it', () => {
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { directories: { buildResources: string } };
  const icon = readFileSync(path.join(REPO, builder.directories.buildResources, 'icon.icns'));
  assert.equal(icon.subarray(0, 4).toString('latin1'), 'icns');
  assert.equal(icon.readUInt32BE(4), icon.length);
});

test('the download is made from the production build, as a dmg and a zip for arm64', () => {
  const manifest = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.equal(manifest.scripts.dist, 'npm run build && electron-builder --mac dmg zip --arm64 -c.directories.output=out/dist');
  assert.equal(manifest.scripts.build, 'BINNACLE_SMOKE_BUILD=0 electron-vite build');
});

test('the shipped notices carry the licence of the adapted agent crab art, which the component names by SPDX id and copyright line', () => {
  const notices = readFileSync(path.join(REPO, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  const crab = readFileSync(path.join(REPO, 'src/renderer/components/AgentCrab.tsx'), 'utf8');
  assert.match(notices, /MIT License\n\nCopyright \(c\) 2026 johnnyvizz\n\nPermission is hereby granted/);
  assert.ok(crab.startsWith('// SPDX-License-Identifier: MIT\n// Copyright (c) 2026 johnnyvizz\n'));
});
