export type FocusAfterTabsChanged = 'selected-tab' | 'empty-state' | null;

export const SESSION_START_FOCUS_SELECTOR = '.empty-state .session-start-text';
export const FOLDER_GONE_FOCUS_SELECTOR = '.empty-state .folder-gone-text';

export function emptyStateFocusTarget(area: Pick<ParentNode, 'querySelector'> | null | undefined): HTMLElement | null {
  if (!area) return null;
  return area.querySelector<HTMLElement>(FOLDER_GONE_FOCUS_SELECTOR) ?? area.querySelector<HTMLElement>(SESSION_START_FOCUS_SELECTOR);
}

export function clickCameFromPointer(clickDetail: number): boolean {
  return clickDetail > 0;
}

export type FocusPlace = 'tab' | 'lost' | 'elsewhere';

const SESSION_TAB_SELECTOR = '.session-tab';
const HIDDEN_SELECTOR = '[hidden]';

export interface TabsSeen {
  ids: readonly string[];
  selectedId: string | null;
}

export const NO_TABS_SEEN: TabsSeen = { ids: [], selectedId: null };

export function focusPlace(focused: Pick<Element, 'closest'> | null, body: unknown): FocusPlace {
  if (focused === null || focused === body || focused.closest(HIDDEN_SELECTOR) !== null) return 'lost';
  return focused.closest(SESSION_TAB_SELECTOR) === null ? 'elsewhere' : 'tab';
}

export function focusAfterTabsChanged(previous: TabsSeen, current: TabsSeen, focus: FocusPlace): FocusAfterTabsChanged {
  if (focus === 'elsewhere') return null;
  const removed = previous.ids.some((id) => !current.ids.includes(id));
  const added = current.ids.some((id) => !previous.ids.includes(id));
  if (added) return null;
  if (removed) return current.ids.length > 0 ? 'selected-tab' : 'empty-state';
  return selectionMoved(previous, current) ? 'selected-tab' : null;
}

function selectionMoved(previous: TabsSeen, current: TabsSeen): boolean {
  return previous.selectedId !== current.selectedId && isListed(previous) && isListed(current);
}

function isListed(seen: TabsSeen): boolean {
  return seen.ids.some((id) => id === seen.selectedId);
}

export function observeStripAndTabs(strip: HTMLElement, observer: ResizeObserver): void {
  observer.observe(strip);
  for (const tab of strip.children) observer.observe(tab);
}
