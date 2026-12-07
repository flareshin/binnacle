const UNSHOWN = '\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u115f\\u1160\\u200b\\u200e\\u200f\\u2028-\\u202e\\u2060-\\u2069\\u2800\\u3164\\ufeff\\uffa0\\u{e0000}-\\u{e007f}';
export const UNSHOWN_CHARS = new RegExp(`[${UNSHOWN}]`, 'gu');
const ONE_UNSHOWN_CHAR = new RegExp(`[${UNSHOWN}]`, 'u');

export function hasUnshownChars(text: string): boolean {
  return ONE_UNSHOWN_CHAR.test(text);
}

const JOINER_CHAR = /[\u200c\u200d]/u;

export function hasUnseenNameChars(name: string): boolean {
  return ONE_UNSHOWN_CHAR.test(name) || JOINER_CHAR.test(name);
}

export function singleLine(text: string, maxChars: number = Number.POSITIVE_INFINITY): string {
  const flat = text.replace(UNSHOWN_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return flat.length <= maxChars ? flat : `${flat.slice(0, maxChars - 1)}…`;
}
