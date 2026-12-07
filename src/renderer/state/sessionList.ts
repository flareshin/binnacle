import { MAX_INPUT_CHARS, type SessionView } from '../../shared/ipc.ts';

export function chunkInput(data: string, limit: number = MAX_INPUT_CHARS): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + limit, data.length);
    if (end < data.length && isHighSurrogate(data.charCodeAt(end - 1))) end--;
    chunks.push(data.slice(start, end));
    start = end;
  }
  return chunks;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export class ResizeSync {
  #sent: [number, number] | null = null;

  afterFit(cols: number, rows: number): [number, number] | null {
    if (this.#sent && this.#sent[0] === cols && this.#sent[1] === rows) return null;
    this.#sent = [cols, rows];
    return [cols, rows];
  }
}

export function withoutSession(sessions: readonly SessionView[], sessionId: string): SessionView[] {
  return sessions.some((session) => session.id === sessionId) ? sessions.filter((session) => session.id !== sessionId) : [...sessions];
}
