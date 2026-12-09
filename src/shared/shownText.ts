import { hasUnseenNameChars } from './singleLine.ts';

export type ShownPart = { kind: 'text'; text: string } | { kind: 'unseen'; codePoint: string };
export type ShownText = readonly ShownPart[];

const TAB = '\t';
const ZERO_WIDTH_JOINER = '‍';
const EMOJI_VARIATION_SELECTORS = new Set(['︎', '️']);
const KEYCAP_BASE = /^[0-9#*]$/;
const KEYCAP = '⃣';
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
const BEFORE_JOINER = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}️]$/u;
const FORMAT_CHAR = /^\p{Cf}$/u;

export function shownText(text: string): ShownText {
  const chars = [...text];
  const parts: ShownPart[] = [];
  chars.forEach((char, index) => {
    if (isMarked(char, chars[index - 1], chars[index + 1])) {
      parts.push({ kind: 'unseen', codePoint: codePointName(char) });
      return;
    }
    const last = parts.at(-1);
    if (last?.kind === 'text') last.text += char;
    else parts.push({ kind: 'text', text: char });
  });
  return parts;
}

export function holdsUnseen(text: ShownText): boolean {
  return text.some((part) => part.kind === 'unseen');
}

export function plainShownText(text: ShownText): string {
  return text.map((part) => (part.kind === 'text' ? part.text : `[${part.codePoint}]`)).join('');
}

export function withUnseenEscaped(text: string): string {
  return plainShownText(shownText(text));
}

export function codePointName(char: string): string {
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

function isMarked(char: string, before: string | undefined, after: string | undefined): boolean {
  if (char === TAB || !(hasUnseenNameChars(char) || FORMAT_CHAR.test(char))) return false;
  return !joinsEmoji(char, before ?? '', after ?? '');
}

function joinsEmoji(char: string, before: string, after: string): boolean {
  if (EMOJI_VARIATION_SELECTORS.has(char)) return PICTOGRAPH.test(before) || (KEYCAP_BASE.test(before) && after === KEYCAP);
  if (char === ZERO_WIDTH_JOINER) return BEFORE_JOINER.test(before) && PICTOGRAPH.test(after);
  return false;
}
