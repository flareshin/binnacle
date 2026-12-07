import { accessSync, chmodSync, constants, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { detectKeel, execSetupCommand, type KeelDetection } from '../../src/main/keelSetup.ts';
import { keelPluginEnabled } from '../../src/main/settingsEnv.ts';
import type { SpawnEnv } from '../../src/main/spawnEnv.ts';

export interface KeelInstall {
  home: string;
  setPlugin(enabled: boolean, configDir?: string): void;
  setLinkExit(code: number): void;
  probe(env: SpawnEnv): () => Promise<KeelDetection>;
}

export function installKeelFixture(home: string): KeelInstall {
  const executable = (file: string, body: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  const linkExitFile = path.join(home, 'link-exit');
  mkdirSync(path.join(home, 'git', 'keel', '.git'), { recursive: true });
  executable(path.join(home, '.claude', 'bin', 'keel'), 'exit 0');
  executable(path.join(home, 'git', 'keel', 'bin', 'link'), `exit "$(cat '${linkExitFile}')"`);
  writeFileSync(linkExitFile, '0');

  const setPlugin = (enabled: boolean, configDir = path.join(home, '.claude')) => {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'keel@keel': enabled } }));
  };
  return {
    home,
    setPlugin,
    setLinkExit: (code) => writeFileSync(linkExitFile, String(code)),
    probe: (env) => () =>
      detectKeel({
        home,
        env,
        nodePath: process.execPath,
        isExecutable: async (file) => isExecutableFile(file),
        pathExists: existsSync,
        pluginEnabled: (file) => keelPluginEnabled(file),
        run: execSetupCommand,
      }),
  };
}

function isExecutableFile(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
