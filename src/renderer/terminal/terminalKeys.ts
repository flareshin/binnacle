const FOCUS_MOVE_KEY = 'Tab';

export function terminalTakesKey(ended: boolean, key: string): boolean {
  return !(ended && key === FOCUS_MOVE_KEY);
}
