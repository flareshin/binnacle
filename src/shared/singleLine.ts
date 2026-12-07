const CONTROL_OR_BREAK = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const BIDI_CONTROL = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function singleLine(text: string, maxChars: number = Number.POSITIVE_INFINITY): string {
  const flat = text.replace(BIDI_CONTROL, '').replace(CONTROL_OR_BREAK, ' ').trim();
  return flat.length <= maxChars ? flat : `${flat.slice(0, maxChars - 1)}…`;
}
