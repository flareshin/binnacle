export function fakeAnthropicKey(...parts: string[]): string {
  return ['sk', 'ant', ...parts].join('-');
}
