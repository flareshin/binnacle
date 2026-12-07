export function fakeAnthropicKey(...parts: string[]): string {
  return fakeKey('sk', 'ant', ...parts);
}

export function fakeKey(...parts: string[]): string {
  return parts.join('-');
}

export function urlWithPassword(scheme: string, user: string, password: string, rest: string): string {
  return `${scheme}://${[user, password].join(':')}@${rest}`;
}
