import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RunTool } from '../../src/main/update/bundle.ts';

export const BUNDLE_ID = 'io.github.flareshin.binnacle';

export const runTool: RunTool = async (file, args) => {
  try {
    return { exitCode: 0, stdout: execFileSync(file, [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) };
  } catch (error) {
    return { exitCode: (error as { status?: number | null }).status ?? null, stdout: '' };
  }
};

export function makeBundle(dir: string, version: string, options: { bundleId?: string; name?: string; marker?: string; sign?: boolean } = {}): string {
  const bundle = path.join(dir, options.name ?? 'binnacle.app');
  mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(
    path.join(bundle, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${options.bundleId ?? BUNDLE_ID}</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleExecutable</key><string>binnacle</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
  );
  const executable = path.join(bundle, 'Contents', 'MacOS', 'binnacle');
  writeFileSync(executable, `#!/bin/sh\necho ${options.marker ?? version}\n`);
  chmodSync(executable, 0o755);
  if (options.sign !== false) execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
  return bundle;
}

export function zipOf(source: string, zipFile: string, keepParent = true): string {
  execFileSync('/usr/bin/ditto', ['-c', '-k', ...(keepParent ? ['--keepParent'] : []), source, zipFile]);
  return zipFile;
}
