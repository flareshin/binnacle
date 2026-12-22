const DISABLED_CONTROL_SELECTOR = ':disabled';

export function pressLandsOnDisabledControl(target: { closest?: (selector: string) => unknown } | null): boolean {
  return (target?.closest?.(DISABLED_CONTROL_SELECTOR) ?? null) !== null;
}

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

export function panelTabSwitchedUnderFocus(held: GateRegion | null, focusOnBody: boolean): boolean {
  return held !== null && held !== 'rail' && focusOnBody;
}

export function overlayJustOpened(wasExpanded: boolean, expanded: boolean, inColumn: boolean): boolean {
  return !wasExpanded && expanded && !inColumn;
}

export function overlayOpenerAmong<Focused>(focused: Focused | null, body: unknown, railToggle: unknown): Focused | null {
  return focused === body || focused === railToggle ? null : focused;
}

export type PanelFocusPlace = 'shown-tab' | 'other-tab' | 'in-panel' | 'outside';

export function panelFocusPlace(focused: Pick<Element, 'id' | 'closest'> | null, shownTabId: string): PanelFocusPlace {
  if (focused === null) return 'outside';
  if (focused.closest('.panel-tab') !== null) return focused.id === shownTabId ? 'shown-tab' : 'other-tab';
  return focused.closest('.gate-panel') === null ? 'outside' : 'in-panel';
}

export function shownTabTakesFocus(place: PanelFocusPlace, drawn: readonly GateRegion[]): boolean {
  if (place === 'other-tab') return true;
  return place === 'outside' && drawn.includes('overlay-panel');
}

export type SidebarRegion = 'sidebar' | 'sidebar-rail';

export interface HeldSidebarFocus {
  region: SidebarRegion;
  key: string | null;
}

export function closedWithFocusLost(wasShown: boolean, shown: boolean, focusOnBody: boolean): boolean {
  return wasShown && !shown && focusOnBody;
}

export function focusGoesWithBulkBar(focused: Pick<Element, 'closest'> | null, body: unknown): boolean {
  return focused === null || focused === body || focused.closest('.bulk-bar') !== null;
}

export type BannerFocusTarget = 'next-banner' | 'selected-row';

export function bannerFocusAfterLoss(held: boolean, focusOnBody: boolean, bannerButtonDrawn: boolean): BannerFocusTarget | null {
  if (!held || !focusOnBody) return null;
  return bannerButtonDrawn ? 'next-banner' : 'selected-row';
}

export function openPopoverTakesEscape(page: Pick<Document, 'querySelector'>): boolean {
  return page.querySelector(':popover-open') !== null;
}

export function overlayTakesEscape(drawn: readonly GateRegion[], claimedElsewhere: boolean): boolean {
  return drawn.includes('overlay-panel') && !claimedElsewhere;
}

export function overlayClosesUnderFocus(drawn: readonly GateRegion[]): boolean {
  return drawn.includes('overlay-panel');
}

interface Focusable {
  isConnected: boolean;
  focus: () => void;
}

export function focusFirstTaking(candidates: readonly (Focusable | null)[], page: { activeElement: unknown }): void {
  for (const candidate of candidates) {
    if (candidate === null || !candidate.isConnected) continue;
    candidate.focus();
    if (page.activeElement === candidate) return;
  }
}
