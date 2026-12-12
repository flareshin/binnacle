export interface DmgEntry {
  path: string;
  x: number;
  y: number;
  type: string;
  name?: string;
}

export interface DmgSettings {
  window: { size: { width: number; height: number } };
  contents: DmgEntry[];
  [key: string]: unknown;
}

export const HIDDEN_DMG_FILES = ['.background.tiff', '.VolumeIcon.icns'];
const BELOW_WINDOW = 500;

export const withHiddenFilesBelowWindow = (settings: DmgSettings): DmgSettings => {
  const { width, height } = settings.window.size;
  const parked = HIDDEN_DMG_FILES.map((name, index) => ({
    path: name,
    x: Math.round((width * (index + 1)) / (HIDDEN_DMG_FILES.length + 1)),
    y: height + BELOW_WINDOW,
    type: 'position',
  }));
  return { ...settings, contents: [...settings.contents, ...parked] };
};

export interface DmgbuildDownload {
  releaseName: string;
  filenameWithExt: string;
  checksums: Record<string, string>;
}

export const dmgbuildDownloadOf = (builderSource: string, arch: string): DmgbuildDownload => {
  const releaseName = /releaseName: "(dmg-builder@[\d.]+)"/.exec(builderSource)?.[1];
  const fileTemplate = /filenameWithExt: `(dmgbuild-bundle-\$\{arch\}-[0-9a-f]+\.tar\.gz)`/.exec(builderSource)?.[1];
  if (releaseName === undefined || fileTemplate === undefined) {
    throw new Error('The dmg builder no longer names its dmgbuild download the way this script reads it.');
  }
  const filenameWithExt = fileTemplate.replace('${arch}', arch);
  const checksum = new RegExp(`"${filenameWithExt.replaceAll('.', '\\.')}": "([0-9a-f]{64})"`).exec(builderSource)?.[1];
  if (checksum === undefined) {
    throw new Error(`The dmg builder lists no checksum for ${filenameWithExt}.`);
  }
  return { releaseName, filenameWithExt, checksums: { [filenameWithExt]: checksum } };
};

export const dmgbuildArchOf = (nodeArch: string): string => (nodeArch === 'arm64' ? 'arm64' : 'x86_64');

export const DMGBUILD_PARKED_USAGE = 'usage: dmgbuild-parked.ts -s <settings file> <volume name> <dmg file>';

export interface DmgbuildTools {
  readText(file: string): string;
  writeText(file: string, text: string): void;
  dmgbuildFile(): Promise<string>;
  run(file: string, args: string[]): number | null;
}

export type ParkedRun = { status: number; message?: string };

export const runDmgbuildWithHiddenFilesBelowWindow = async (args: string[], tools: DmgbuildTools): Promise<ParkedRun> => {
  const settingsFile = args.includes('-s') ? args[args.indexOf('-s') + 1] : undefined;
  if (settingsFile === undefined) return { status: 2, message: DMGBUILD_PARKED_USAGE };
  const settings = JSON.parse(tools.readText(settingsFile)) as DmgSettings;
  tools.writeText(settingsFile, JSON.stringify(withHiddenFilesBelowWindow(settings), null, 2));
  return { status: tools.run(await tools.dmgbuildFile(), args) ?? 1 };
};
