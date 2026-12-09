export function sessionOnScreen(selectedSessionId: string | null, windowFocused: boolean): string | null {
  return windowFocused ? selectedSessionId : null;
}
