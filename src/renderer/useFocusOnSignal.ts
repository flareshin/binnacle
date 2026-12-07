import { useEffect, useState } from 'react';
import { FocusSignalTracker } from './state/focusSignal.ts';

export function useFocusOnSignal(focusSignal: number, visible: boolean, focus: () => void): void {
  const [tracker] = useState(() => new FocusSignalTracker(focusSignal));
  useEffect(() => {
    if (tracker.shouldFocus(focusSignal, visible)) focus();
  }, [focusSignal]);
}
