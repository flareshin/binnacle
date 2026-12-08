export type FocusAfterTabsChanged = 'selected-tab' | 'new-session-button' | null;

export function focusAfterTabsChanged(previousIds: readonly string[], currentIds: readonly string[], focusLost: boolean): FocusAfterTabsChanged {
  if (!focusLost) return null;
  const removed = previousIds.some((id) => !currentIds.includes(id));
  const added = currentIds.some((id) => !previousIds.includes(id));
  if (!removed || added) return null;
  return currentIds.length > 0 ? 'selected-tab' : 'new-session-button';
}

export function observeStripAndTabs(strip: HTMLElement, observer: ResizeObserver): void {
  observer.observe(strip);
  for (const tab of strip.children) observer.observe(tab);
}
