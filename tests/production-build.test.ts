import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const REPO = path.resolve(import.meta.dirname, '..');
const EMITTED_CODE = /\.(?:c|m)?js$|\.html$/;
const ARRAY_LITERAL = /\[[^[\]]*\]/g;

function emittedCode(outDir: string): Map<string, string> {
  const files = readdirSync(outDir, { recursive: true, encoding: 'utf8' }).filter((file) => EMITTED_CODE.test(file));
  return new Map(files.map((file) => [file, readFileSync(path.join(outDir, file), 'utf8')]));
}

function namesSource(literal: string, source: string): boolean {
  return new RegExp(`(["'\`])${source}\\1`).test(literal);
}

let releaseOut: string | null = null;
after(() => {
  if (releaseOut !== null) rmSync(releaseOut, { recursive: true, force: true });
});

function releaseBuild(): string {
  if (releaseOut !== null) return releaseOut;
  releaseOut = mkdtempSync(path.join(os.tmpdir(), 'binnacle-prod-build-'));
  execFileSync('npm', ['run', 'build', '--silent', '--', '--outDir', releaseOut, '--logLevel', 'error'], {
    cwd: REPO,
    env: { ...process.env, BINNACLE_SMOKE_BUILD: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return releaseOut;
}

function arraysNaming(code: string, sources: readonly string[]): string[] {
  return (code.match(ARRAY_LITERAL) ?? []).filter((literal) => sources.every((source) => namesSource(literal, source)));
}

test('the production build compiles the smoke gate to false even when the smoke flag is set', () => {
  const outDir = releaseBuild();
  const bundle = readFileSync(path.join(outDir, 'main', 'index.js'), 'utf8');
  const gate = /SMOKE_PATH_ENABLED = [^;\n]*/.exec(bundle)?.[0];
  assert.equal(gate, 'SMOKE_PATH_ENABLED = !app.isPackaged || false');
  assert.deepEqual(bundle.match(/\bsettingSources\b[^,\n]*/g), ['settingSources: [...CHAT_SETTING_SOURCES]']);
  const fullSources = /var CHAT_SETTING_SOURCES = (\[[^\]]*\]);/.exec(bundle)?.[1];
  assert.deepEqual(JSON.parse(fullSources ?? 'null'), ['user', 'project', 'local']);
  assert.equal(bundle.match(/var CHAT_SETTING_SOURCES = /g)?.length, 1);
  assert.match(bundle, /function sdkQueryStarter\(sdkQuery\) \{\s*return \(prompt, request\) => sdkQuery\(\{\s*prompt,\s*options: chatQueryOptions\(request\)\s*\}\);\s*\}/);
  assert.match(bundle, /function chatSettingSources\(sessionId\) \{\s*return Promise\.resolve\(CHAT_SETTING_SOURCES\);\s*\}/);
  for (const name of ['smokeSettingSources', 'SETTING_SOURCES_WITHOUT_USER', 'smokeStepAsks', 'startSmokeQuery', 'deferredChatQuery', 'smokeChosenSources', 'scratchGitRepoRefusal']) assert.ok(!bundle.includes(name), name);
});

test('no file of the release build holds a list of setting sources that names project and local without user', () => {
  const outDir = releaseBuild();
  const emitted = emittedCode(outDir);
  assert.deepEqual(['main', 'preload', 'renderer'].filter((part) => ![...emitted.keys()].some((file) => file.startsWith(`${part}${path.sep}`))), []);
  const withUser = [...emitted.values()].flatMap((code) => arraysNaming(code, ['user', 'project', 'local']));
  assert.ok(withUser.length >= 1, 'the scan finds the full list of setting sources');
  const withoutUser = [...emitted].flatMap(([file, code]) => arraysNaming(code, ['project', 'local']).filter((literal) => !namesSource(literal, 'user')).map((literal) => `${file}: ${literal}`));
  assert.deepEqual(withoutUser, []);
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
  assert.ok(bundle.includes('return (prompt, request) => smokeStepAsks(process.env) ? startSmokeQuery(sdkQuery, prompt, request) : sdkQuery({'));
  assert.ok(bundle.includes('SETTING_SOURCES_WITHOUT_USER = ["project", "local"]'));
  assert.deepEqual(bundle.match(/settingSources:[^,\n]*/g), ['settingSources: [...CHAT_SETTING_SOURCES]', 'settingSources: [...settingSources]']);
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

test('the dmg window shows the two install steps on a background drawn for its size at 1x and 2x, with the app left of the Applications link', () => {
  interface DmgEntry { x: number; y: number; type: string; path?: string }
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { dmg: { background: string; window: { width: number; height: number }; iconSize: number; contents: DmgEntry[] } };
  const { background, window, iconSize, contents } = builder.dmg;
  const info = execFileSync('/usr/bin/tiffutil', ['-info', path.join(REPO, background)], { encoding: 'utf8' });
  const sizes = [...info.matchAll(/Image Width: (\d+) Image Length: (\d+)/g)].map((found) => [Number(found[1]), Number(found[2])]);
  assert.deepEqual(sizes, [[window.width, window.height], [window.width * 2, window.height * 2]]);
  const [appIcon, applicationsLink] = contents;
  assert.equal(contents.length, 2);
  assert.equal(appIcon!.type, 'file');
  assert.deepEqual({ type: applicationsLink!.type, path: applicationsLink!.path }, { type: 'link', path: '/Applications' });
  assert.ok(appIcon!.x < applicationsLink!.x);
  for (const icon of contents) {
    assert.ok(icon.x - iconSize / 2 >= 0 && icon.x + iconSize / 2 <= window.width);
    assert.ok(icon.y - iconSize / 2 >= 0 && icon.y + iconSize / 2 <= window.height);
  }
  const drawing = readFileSync(path.join(REPO, 'build-resources', 'dmg-background.svg'), 'utf8');
  assert.match(drawing, new RegExp(`width="${window.width}" height="${window.height}"`));
  const nameBands = [...drawing.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="\d+" rx/g)].map((found) => ({ centre: Number(found[1]) + Number(found[3]) / 2, top: Number(found[2]) }));
  assert.deepEqual(nameBands.map((band) => band.centre), contents.map((icon) => icon.x));
  for (const band of nameBands) assert.ok(band.top >= appIcon!.y + iconSize / 2);
  const bandFill = /<g fill="#([0-9A-Fa-f]{6})">\s*<rect x="\d+" y="\d+" width="\d+" height="(\d+)" rx/.exec(drawing)!;
  const probeDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-dmg-background-'));
  try {
    const bitmapFile = path.join(probeDir, 'background.bmp');
    execFileSync('/usr/bin/sips', ['-s', 'format', 'bmp', path.join(REPO, background), '--out', bitmapFile]);
    const bitmap = readFileSync(bitmapFile);
    const [pixelsAt, bitmapWidth, bitmapHeight, bytesPerPixel] = [bitmap.readUInt32LE(10), bitmap.readInt32LE(18), bitmap.readInt32LE(22), bitmap.readUInt16LE(28) / 8];
    const rowBytes = Math.ceil((bitmapWidth * bytesPerPixel) / 4) * 4;
    const colourAt = (x: number, y: number): string => {
      const row = bitmapHeight < 0 ? y : bitmapHeight - 1 - y;
      const at = pixelsAt + row * rowBytes + x * bytesPerPixel;
      return [bitmap[at + 2]!, bitmap[at + 1]!, bitmap[at]!].map((channel) => channel.toString(16).padStart(2, '0')).join('');
    };
    for (const band of nameBands) {
      assert.equal(colourAt(band.centre, band.top + Number(bandFill[2]) / 2), bandFill[1]!.toLowerCase(), 'the picture in the dmg has the name bands where the drawing puts them');
    }
    assert.notEqual(colourAt(window.width / 2, nameBands[0]!.top + Number(bandFill[2]) / 2), bandFill[1]!.toLowerCase());
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
  const FINDER_BARS = 80;
  const lowestText = Math.max(...[...drawing.matchAll(/<text x="[\d.]+" y="([\d.]+)"/g)].map((found) => Number(found[1])));
  assert.ok(lowestText <= window.height - FINDER_BARS, 'the title bar, path bar and status bar take window height, so the last line of text stays above them');
  assert.match(drawing, />Install binnacle</);
  assert.match(drawing, />Drag binnacle to Applications</);
  assert.match(drawing, /Privacy &amp; Security/);
  assert.match(drawing, /choose Open Anyway/);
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
