import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';

const INITIAL_FOCUS_ATTRIBUTE = 'data-initial-focus';

export function initialFocus(wanted = true): { autoFocus?: true; [INITIAL_FOCUS_ATTRIBUTE]?: '' } {
  return wanted ? { autoFocus: true, [INITIAL_FOCUS_ATTRIBUTE]: '' } : {};
}

export function focusInitialAround(element: HTMLElement): void {
  const dialog = element.closest('dialog');
  if (dialog !== null) focusInitial(dialog);
}

export function focusInitial(dialog: Pick<HTMLDialogElement, 'querySelector'>): void {
  dialog.querySelector<HTMLElement>(`[${INITIAL_FOCUS_ATTRIBUTE}]`)?.focus();
}

export function showSheetOnce(dialog: Pick<HTMLDialogElement, 'open' | 'showModal' | 'querySelector'>): void {
  if (dialog.open) return;
  dialog.showModal();
  focusInitial(dialog);
}

export function closeSheetLeftOpen(dialog: Pick<HTMLDialogElement, 'open' | 'close'>): boolean {
  if (!dialog.open) return false;
  dialog.close();
  return true;
}

type FocusHolder = Pick<Document, 'activeElement' | 'body'>;

export function announceReturnedFocus(page: FocusHolder, afterCommit: (announce: () => void) => void): void {
  const returned = page.activeElement;
  if (returned === null || returned === page.body) return;
  afterCommit(() => {
    if (page.activeElement === returned) returned.dispatchEvent(new Event('focusin', { bubbles: true }));
  });
}

interface SheetProps {
  title: string;
  onDismiss: () => void;
  dismissible?: boolean;
  children: ReactNode;
}

export function Sheet({ title, onDismiss, dismissible = true, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const unmounted = useRef(false);

  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => {
      unmounted.current = true;
      if (dialog && closeSheetLeftOpen(dialog)) announceReturnedFocus(document, queueMicrotask);
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    showSheetOnce(dialog);
    const onCancel = (event: Event) => {
      if (!dismissible) event.preventDefault();
    };
    const onClose = () => {
      if (!unmounted.current) onDismiss();
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
    };
  }, [dismissible, onDismiss]);

  return (
    <dialog ref={ref} className="sheet" aria-labelledby={titleId} {...({ closedby: dismissible ? 'closerequest' : 'none' } as Record<string, string>)}>
      <h1 id={titleId} className="sheet-title">
        {title}
      </h1>
      {children}
    </dialog>
  );
}
