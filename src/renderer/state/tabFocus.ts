export type FocusAfterTabsChanged = 'selected-tab' | 'empty-state-action' | null;

export const EMPTY_STATE_ACTION_SELECTOR = '.empty-actions .btn-ui:not(:disabled)';
export const FOLDER_GONE_FOCUS_SELECTOR = '.empty-state .folder-gone-text';

export function emptyStateFocusTarget(area: Pick<ParentNode, 'querySelector'> | null | undefined): HTMLElement | null {
  if (!area) return null;
  return area.querySelector<HTMLElement>(FOLDER_GONE_FOCUS_SELECTOR) ?? area.querySelector<HTMLElement>(EMPTY_STATE_ACTION_SELECTOR);
}

export function focusAfterTabsChanged(previousIds: readonly string[], currentIds: readonly string[], focusLost: boolean): FocusAfterTabsChanged {
  if (!focusLost) return null;
  const removed = previousIds.some((id) => !currentIds.includes(id));
  const added = currentIds.some((id) => !previousIds.includes(id));
  if (!removed || added) return null;
  return currentIds.length > 0 ? 'selected-tab' : 'empty-state-action';
}

export function observeStripAndTabs(strip: HTMLElement, observer: ResizeObserver): void {
  observer.observe(strip);
  for (const tab of strip.children) observer.observe(tab);
}
