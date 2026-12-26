import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { dmgbuildArchOf, dmgbuildDownloadOf, HIDDEN_DMG_FILES, runDmgbuildWithHiddenFilesBelowWindow, withHiddenFilesBelowWindow } from '../scripts/release/dmgSettings.ts';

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
  assert.equal(manifest.dependencies['@anthropic-ai/claude-agent-sdk'], '0.3.354');
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { files: string[] };
  assert.ok(builder.files.includes('!node_modules/@anthropic-ai/claude-agent-sdk-*/**'));
  const config = readFileSync(path.join(REPO, 'electron.vite.config.ts'), 'utf8');
  assert.match(config, /external: \['node-pty', '@anthropic-ai\/claude-agent-sdk'\]/);
});

test('every package the built main code imports by name is a dependency the packaged app carries', () => {
  const bundle = readFileSync(path.join(releaseBuild(), 'main', 'index.js'), 'utf8');
  const imported = [...new Set([...bundle.matchAll(/^import [^;\n]*? from ["']([^"'./][^"']*)["']/gm)].map((found) => found[1]!))];
  const packages = imported.filter((name) => name !== 'electron' && !name.startsWith('node:'));
  assert.deepEqual([...packages].sort(), ['@anthropic-ai/claude-agent-sdk', 'node-pty', 'zod']);
  const manifest = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { files: string[] };
  for (const name of packages) {
    assert.ok(Object.hasOwn(manifest.dependencies, name), `${name} is a runtime dependency`);
    assert.ok(!builder.files.includes(`!node_modules/${name}/**`), `${name} is not left out of the package`);
  }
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

test('the README offers this version of the dmg as a button and a text link, or no download and the source build', () => {
  const { version } = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const readme = readFileSync(path.join(REPO, 'README.md'), 'utf8');
  const asset = `https://github.com/flareshin/binnacle/releases/download/v${version}/binnacle-${version}-arm64.dmg`;
  const downloads = readme.match(/https:\/\/github\.com\/flareshin\/binnacle\/releases\/(latest\/)?download\/[^\s")]+/g) ?? [];
  if (downloads.length === 0) {
    assert.ok(readme.includes('<a href="#build-from-source">'), 'link the button to the source build');
    assert.ok(readme.includes('There is no published download yet.'), 'say that there is no download');
    return;
  }
  assert.deepEqual(downloads.filter((address) => address !== asset), [], 'offer no other version');
  assert.ok(readme.includes(`<a href="${asset}">`), 'link the button to this version of the dmg');
  assert.ok(readme.includes(`](${asset})`), 'offer the same download as a text link');
  assert.ok(!readme.includes('There is no published download yet.'), 'do not deny the download it offers');
});

test('every address of the binnacle repository names its public owner', () => {
  const ADDRESS = String.raw`(github\.com[/:](repos/)?|githubusercontent\.com/|\[)[A-Za-z0-9_.-]+/binnacle`;
  const found = execFileSync('/usr/bin/git', ['grep', '-I', '-i', '-o', '-E', ADDRESS], { cwd: REPO, encoding: 'utf8' }).trim().split('\n');
  assert.ok(found.length > 10, 'find the addresses in the app and its documents');
  assert.deepEqual(found.filter((address) => !/[/:[]flareshin\/binnacle$/.test(address)), []);
});

test('the dmg window centers both instructions and the arrow, leaving Finder names clear at 1x and 2x', () => {
  interface DmgEntry { x: number; y: number; type: string; path?: string }
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { dmg: { background: string; window: { width: number; height: number }; iconSize: number; contents: DmgEntry[] } };
  const { background, window, iconSize, contents } = builder.dmg;
  const info = execFileSync('/usr/bin/tiffutil', ['-info', path.join(REPO, background)], { encoding: 'utf8' });
  const sizes = [...info.matchAll(/Image Width: (\d+) Image Length: (\d+)/g)].map((found) => [Number(found[1]), Number(found[2])]);
  assert.deepEqual(sizes, [[window.width, window.height], [window.width * 2, window.height * 2]]);
  const resolutions = [...info.matchAll(/Resolution: (\d+), (\d+)/g)].map((found) => [Number(found[1]), Number(found[2])]);
  assert.deepEqual(resolutions, [[72, 72], [144, 144]]);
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
  const center = window.width / 2;
  assert.equal(appIcon!.x + applicationsLink!.x, window.width);
  assert.equal(appIcon!.y, applicationsLink!.y);
  assert.match(drawing, new RegExp(`<text x="${center}" [^>]*>Install binnacle</text>`));
  assert.match(drawing, new RegExp(`<text x="${center}" [^>]*>Drag binnacle to Applications, then open it from there</text>`));

  const probeDir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-dmg-background-'));
  try {
    for (const scale of [1, 2]) {
      const layer = path.join(probeDir, `layer-${scale}.tiff`);
      const bitmapFile = path.join(probeDir, `background-${scale}.bmp`);
      execFileSync('/usr/bin/tiffutil', ['-extract', String(scale - 1), path.join(REPO, background), '-out', layer]);
      execFileSync('/usr/bin/sips', ['-s', 'format', 'bmp', layer, '--out', bitmapFile]);
      const bitmap = readFileSync(bitmapFile);
      const pixelsAt = bitmap.readUInt32LE(10);
      const width = bitmap.readInt32LE(18);
      const height = bitmap.readInt32LE(22);
      assert.deepEqual([width, Math.abs(height)], [window.width * scale, window.height * scale]);
      const bytesPerPixel = bitmap.readUInt16LE(28) / 8;
      const rowBytes = Math.ceil((width * bytesPerPixel) / 4) * 4;
      const rgb = (x: number, y: number) => {
        const row = height < 0 ? y * scale : height - 1 - y * scale;
        const at = pixelsAt + row * rowBytes + x * scale * bytesPerPixel;
        return [bitmap[at + 2]!, bitmap[at + 1]!, bitmap[at]!] as const;
      };
      for (const icon of contents) {
        const bottom = icon.y + iconSize / 2;
        for (let y = bottom + 2; y <= bottom + 30; y++) {
          for (let x = icon.x - 68; x <= icon.x + 68; x++) {
            assert.ok(Math.min(...rgb(x, y)) >= 230, `Finder needs a clear name area at ${x},${y} in the ${scale}x background`);
          }
        }
      }
      const inkBounds = (top: number, bottom: number) => {
        const points: [number, number][] = [];
        for (let y = top; y <= bottom; y++) {
          for (let x = 0; x < window.width; x++) {
            const [red, green] = rgb(x, y);
            if (red < 150 && green < 160) points.push([x, y]);
          }
        }
        assert.ok(points.length, `expected artwork between ${top} and ${bottom} at ${scale}x`);
        const xs = points.map(([x]) => x);
        const ys = points.map(([, y]) => y);
        return { width: Math.max(...xs) - Math.min(...xs), x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      };
      const heading = inkBounds(10, 53);
      const instruction = inkBounds(54, 84);
      assert.ok(instruction.width > window.width / 2, `the ${scale}x background draws the whole instruction, opening from Applications included`);
      const arrow = inkBounds(appIcon!.y - 24, appIcon!.y + 24);
      for (const item of [heading, instruction, arrow]) {
        assert.ok(Math.abs(item.x - center) <= 1.5, `off-center artwork at ${item.x},${item.y} in the ${scale}x background`);
      }
      assert.ok(Math.abs(arrow.y - appIcon!.y) <= 1, 'arrow and icons share a centerline');
      const tip = center + 30;
      for (const offset of [-10, 10]) {
        const [red, , blue] = rgb(tip - 9, appIcon!.y + offset);
        assert.ok(blue - red > 80, 'the arrow points right toward Applications');
      }
    }
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
  const FINDER_BARS = 80;
  const lowestText = Math.max(...[...drawing.matchAll(/<text x="[\d.]+" y="([\d.]+)"/g)].map((found) => Number(found[1])));
  assert.ok(lowestText <= window.height - FINDER_BARS, 'the title bar, path bar and status bar take window height, so the last line of text stays above them');
  assert.match(drawing, /close the alert[\s\S]+System Settings[\s\S]+Privacy &amp; Security[\s\S]+Open Anyway/);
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
  assert.equal(manifest.scripts.dist, 'npm run build && CUSTOM_DMGBUILD_PATH=scripts/release/dmgbuild-parked.ts electron-builder --mac dmg zip --arm64 -c.directories.output=out/dist');
  assert.ok((statSync(path.join(REPO, 'scripts', 'release', 'dmgbuild-parked.ts')).mode & 0o111) !== 0, 'the builder runs this file directly');
  assert.equal(manifest.scripts.build, 'BINNACLE_SMOKE_BUILD=0 electron-vite build');
});

test('the shipped notices carry the licence of the adapted agent crab art, which the component names by SPDX id and copyright line', () => {
  const notices = readFileSync(path.join(REPO, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  const crab = readFileSync(path.join(REPO, 'src/renderer/components/AgentCrab.tsx'), 'utf8');
  assert.match(notices, /MIT License\n\nCopyright \(c\) 2026 johnnyvizz\n\nPermission is hereby granted/);
  assert.ok(crab.startsWith('// SPDX-License-Identifier: MIT\n// Copyright (c) 2026 johnnyvizz\n'));
});

test('the shipped notices name every outside package the code imports and carry the licence text installed with it', () => {
  const notices = readFileSync(path.join(REPO, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  const imported = new Set<string>();
  for (const file of sourceFilesUnder(path.join(REPO, 'src'))) {
    for (const found of readFileSync(file, 'utf8').matchAll(/from '((?:@[^/']+\/)?[^./'][^/']*)/g)) imported.add(found[1]!);
  }
  const packages = [...imported].filter((name) => name !== 'electron' && !name.startsWith('node:'));
  assert.ok(packages.includes('zod') && packages.includes('react') && packages.includes('@xterm/xterm'), 'the scan finds main and window imports');
  for (const name of [...packages, 'node-addon-api', 'scheduler', '@tanstack/virtual-core']) {
    assert.ok(notices.includes(`\n### ${name}\n`), `${name} has a section`);
    if (name === '@anthropic-ai/claude-agent-sdk') continue;
    const dir = path.join(REPO, 'node_modules', name);
    const licenceFile = readdirSync(dir).find((file) => /^licen[cs]e/i.test(file));
    assert.ok(licenceFile !== undefined, `${name} installs a licence file`);
    const licence = readFileSync(path.join(dir, licenceFile), 'utf8').trim();
    assert.ok(notices.includes(licence), `${name}: the notices carry its installed licence text`);
  }
});

function sourceFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

test('the dmg tool is told to put its two hidden files below the window, so Finder showing hidden files does not lay them over the install steps', () => {
  const app = { path: '/build/binnacle.app', x: 180, y: 156, type: 'file' };
  const settings = { title: 'binnacle', window: { size: { width: 660, height: 400 } }, contents: [app] };
  const placed = withHiddenFilesBelowWindow(settings);
  assert.equal(placed.title, 'binnacle');
  assert.deepEqual(placed.contents[0], app);
  assert.deepEqual(placed.contents.slice(1), [
    { path: '.background.tiff', x: 220, y: 900, type: 'position' },
    { path: '.VolumeIcon.icns', x: 440, y: 900, type: 'position' },
  ]);
  assert.deepEqual(HIDDEN_DMG_FILES, ['.background.tiff', '.VolumeIcon.icns']);
  const builder = JSON.parse(readFileSync(path.join(REPO, 'electron-builder.json'), 'utf8')) as { dmg: { background: string } };
  assert.equal(`.background${path.extname(builder.dmg.background)}`, HIDDEN_DMG_FILES[0], 'the dmg tool names its hidden copy after the background file\'s extension');
  assert.equal(settings.contents.length, 1);
});

test('the wrapper asks for the same dmgbuild download the installed builder pins, checksum included, and says so when it cannot read it', () => {
  const builderSource = readFileSync(path.join(REPO, 'node_modules', 'dmg-builder', 'out', 'dmgUtil.js'), 'utf8');
  const download = dmgbuildDownloadOf(builderSource, 'arm64');
  assert.match(download.releaseName, /^dmg-builder@\d+\.\d+\.\d+$/);
  assert.match(download.filenameWithExt, /^dmgbuild-bundle-arm64-[0-9a-f]+\.tar\.gz$/);
  assert.deepEqual(Object.keys(download.checksums), [download.filenameWithExt]);
  assert.ok(builderSource.includes(`"${download.filenameWithExt}": "${download.checksums[download.filenameWithExt]}"`));
  assert.notDeepEqual(dmgbuildDownloadOf(builderSource, 'x86_64').checksums, download.checksums);
  assert.throws(() => dmgbuildDownloadOf('nothing pinned here', 'arm64'), /no longer names its dmgbuild download/);
  assert.throws(() => dmgbuildDownloadOf('releaseName: "dmg-builder@1.2.5"', 'arm64'), /no longer names its dmgbuild download/);
  assert.throws(() => dmgbuildDownloadOf('filenameWithExt: `dmgbuild-bundle-${arch}-75c8a6c.tar.gz`', 'arm64'), /no longer names its dmgbuild download/);
  assert.deepEqual([dmgbuildArchOf('arm64'), dmgbuildArchOf('x64')], ['arm64', 'x86_64']);
  const builderDownloads = createRequire(import.meta.url)('app-builder-lib/out/util/electronGet') as { downloadBuilderToolset: unknown };
  assert.equal(typeof builderDownloads.downloadBuilderToolset, 'function', 'the wrapper downloads through this function of the installed builder');
  assert.throws(() => dmgbuildDownloadOf(builderSource, 'riscv'), /lists no checksum for dmgbuild-bundle-riscv/);
});

test('the wrapper run without a settings file stops with its usage line and builds nothing', () => {
  const run = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'release', 'dmgbuild-parked.ts'), 'binnacle', 'out.dmg'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^usage: dmgbuild-parked\.ts -s <settings file> <volume name> <dmg file>\n$/);
});

test('the wrapper rewrites the settings file before it runs the dmg tool with the builder\'s own arguments, and hands back the tool\'s exit status', async () => {
  const files = new Map([['/tmp/settings.json', JSON.stringify({ window: { size: { width: 660, height: 400 } }, contents: [] })]]);
  const steps: string[] = [];
  const toolsEndingWith = (status: number | null) => ({
    readText: (file: string) => files.get(file)!,
    writeText: (file: string, text: string) => { files.set(file, text); steps.push(`write ${file}`); },
    dmgbuildFile: async () => '/cache/dmgbuild',
    run: (file: string, args: string[]) => { steps.push(`run ${file} ${args.join(' ')}`); return status; },
  });
  const args = ['-s', '/tmp/settings.json', 'binnacle', 'out.dmg'];
  assert.deepEqual(await runDmgbuildWithHiddenFilesBelowWindow(args, toolsEndingWith(0)), { status: 0 });
  assert.deepEqual(steps, ['write /tmp/settings.json', 'run /cache/dmgbuild -s /tmp/settings.json binnacle out.dmg']);
  const written = JSON.parse(files.get('/tmp/settings.json')!) as { contents: { path: string; type: string }[] };
  assert.deepEqual(written.contents.map((entry) => `${entry.type} ${entry.path}`), ['position .background.tiff', 'position .VolumeIcon.icns']);
  assert.deepEqual(await runDmgbuildWithHiddenFilesBelowWindow(args, toolsEndingWith(3)), { status: 3 });
  assert.deepEqual(await runDmgbuildWithHiddenFilesBelowWindow(args, toolsEndingWith(null)), { status: 1 });
  steps.length = 0;
  const usage = { status: 2, message: 'usage: dmgbuild-parked.ts -s <settings file> <volume name> <dmg file>' };
  assert.deepEqual(await runDmgbuildWithHiddenFilesBelowWindow(['binnacle', 'out.dmg'], toolsEndingWith(0)), usage);
  assert.deepEqual(await runDmgbuildWithHiddenFilesBelowWindow(['binnacle', '-s'], toolsEndingWith(0)), usage);
  assert.deepEqual(steps, []);
});
