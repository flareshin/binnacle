export const REFUSED_SWITCHES = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'inspect',
  'inspect-brk',
  'inspect-port',
  'remote-allow-origins',
  'js-flags',
  'load-extension',
  'disable-web-security',
] as const;

const SWITCH_DASHES = /^--?/;

export function refusedSwitch(argv: readonly string[], hasSwitch: (name: string) => boolean): string | null {
  return REFUSED_SWITCHES.find((name) => hasSwitch(name) || argv.some((arg) => namesSwitch(arg, name))) ?? null;
}

function namesSwitch(arg: string, name: string): boolean {
  const withoutDashes = arg.replace(SWITCH_DASHES, '');
  if (withoutDashes === arg) return false;
  return withoutDashes === name || withoutDashes.startsWith(`${name}=`);
}
