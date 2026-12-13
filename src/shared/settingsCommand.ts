const COMMAND_USE_BY_KEY: Readonly<Record<string, string>> = {
  customHeadersHelper: 'Claude runs this command for HTTP headers it adds to its requests.',
  processWrapper: 'Claude puts this command in front of the background processes it starts.',
};
const CREDENTIAL_COMMAND_USE = 'Claude runs this command for credentials.';

export function settingsCommandUse(key: string): string {
  return Object.hasOwn(COMMAND_USE_BY_KEY, key) ? COMMAND_USE_BY_KEY[key]! : CREDENTIAL_COMMAND_USE;
}
