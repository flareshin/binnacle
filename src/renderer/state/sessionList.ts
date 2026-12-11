import { isTerminalDimension, MAX_INPUT_CHARS, type SessionView } from '../../shared/ipc.ts';

export interface TerminalSize {
  cols: number;
  rows: number;
}

export const FALLBACK_TERMINAL_SIZE: TerminalSize = { cols: 120, rows: 32 };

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

export function spawnSize(proposed: TerminalSize | undefined): TerminalSize {
  if (proposed && isTerminalDimension(proposed.cols) && isTerminalDimension(proposed.rows)) return { cols: proposed.cols, rows: proposed.rows };
  return FALLBACK_TERMINAL_SIZE;
}

export interface FitThenAttachDeps {
  resize(cols: number, rows: number): void;
  attach(): () => void;
}

export class FitThenAttach {
  readonly #deps: FitThenAttachDeps;
  readonly #resizeSync = new ResizeSync();
  #detach: (() => void) | null = null;

  constructor(deps: FitThenAttachDeps) {
    this.#deps = deps;
  }

  afterFit(cols: number, rows: number): void {
    const size = this.#resizeSync.afterFit(cols, rows);
    if (size) this.#deps.resize(...size);
    this.#detach ??= this.#deps.attach();
  }

  dispose(): void {
    this.#detach?.();
    this.#detach = null;
  }
}

export function withoutSession(sessions: readonly SessionView[], sessionId: string): SessionView[] {
  return sessions.some((session) => session.id === sessionId) ? sessions.filter((session) => session.id !== sessionId) : [...sessions];
}

export function selectedTabAfter(previousIds: readonly string[], currentIds: readonly string[], selectedId: string | null): string | null {
  if (selectedId === null) return currentIds[0] ?? null;
  if (currentIds.includes(selectedId)) return selectedId;
  const goneAt = previousIds.indexOf(selectedId);
  if (goneAt === -1) return currentIds[0] ?? null;
  const listed = (id: string) => currentIds.includes(id);
  return previousIds.slice(goneAt + 1).find(listed) ?? previousIds.slice(0, goneAt).findLast(listed) ?? currentIds[0] ?? null;
}

export function tabShownOnReturn(rememberedId: string | undefined, tabIds: readonly string[]): string | null {
  return tabIds.find((id) => id === rememberedId) ?? tabIds[0] ?? null;
}

export function sessionReadyForFocus(sessionId: string | null, activeSessionId: string | null, renderedIds: readonly string[]): boolean {
  return sessionId === activeSessionId && renderedIds.some((id) => id === sessionId);
}

export function tabCommandCarriesFocusIntoContent(shownId: string, hiddenId: string | null, focusInHiddenContent: boolean): boolean {
  return shownId !== hiddenId && focusInHiddenContent;
}

export type ClosedTabFocus = 'pending' | 'content' | 'none';

export function closedTabFocus(closedId: string, activeSessionId: string | null, openIds: readonly string[]): ClosedTabFocus {
  if (openIds.includes(closedId) || activeSessionId === closedId) return 'pending';
  return openIds.some((id) => id === activeSessionId) ? 'content' : 'none';
}

export function sessionTabId(sessionId: string): string {
  return `session-tab-${sessionId}`;
}

export function sessionPanelId(sessionId: string): string {
  return `session-panel-${sessionId}`;
}
