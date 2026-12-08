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

export function refusedSwitch(argv: readonly string[], hasSwitch: (name: string) => boolean): string | null {
  return REFUSED_SWITCHES.find((name) => hasSwitch(name) || argv.some((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`))) ?? null;
}
