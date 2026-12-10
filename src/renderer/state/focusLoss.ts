export function leftWithFocus<Key>(present: readonly Key[], held: Key | null, focusOnBody: boolean): boolean {
  return held !== null && focusOnBody && !present.includes(held);
}

export type GateRegion = 'column-panel' | 'overlay-panel' | 'rail';
export type GateFocusTarget = 'panel-tab' | 'rail-toggle';

export function gateRegionsDrawn(inColumn: boolean, expanded: boolean): GateRegion[] {
  if (inColumn) return ['column-panel'];
  return expanded ? ['rail', 'overlay-panel'] : ['rail'];
}

export function gateFocusAfterLoss(drawn: readonly GateRegion[]): GateFocusTarget {
  return drawn.some((region) => region !== 'rail') ? 'panel-tab' : 'rail-toggle';
}

export function overlayClosesOn(key: string, typedText: string | null): boolean {
  return key === 'Escape' && (typedText === null || typedText === '');
}
