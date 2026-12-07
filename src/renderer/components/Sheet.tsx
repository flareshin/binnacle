import { useEffect, useId, useRef, type ReactNode } from 'react';

interface SheetProps {
  title: string;
  onDismiss: () => void;
  dismissible?: boolean;
  children: ReactNode;
}

export function Sheet({ title, onDismiss, dismissible = true, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const onCancel = (event: Event) => {
      if (!dismissible) event.preventDefault();
    };
    const onClose = () => onDismiss();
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
