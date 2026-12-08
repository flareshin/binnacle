const RELEASE_VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;

export type ReleaseVersion = readonly [number, number, number];

export function parseReleaseVersion(text: string): ReleaseVersion | null {
  const match = RELEASE_VERSION.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isNewerVersion(candidate: ReleaseVersion, running: ReleaseVersion): boolean {
  for (let index = 0; index < candidate.length; index++) {
    if (candidate[index]! !== running[index]!) return candidate[index]! > running[index]!;
  }
  return false;
}
