import type { ReactNode } from 'react';

interface ChipPopoverProps {
  id: string;
  label: string;
  className?: string;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

export function ChipPopover({ id, label, className = 'popover', onOpenChange, children }: ChipPopoverProps) {
  return (
    <section
      id={id}
      popover="auto"
      className={className}
      role="dialog"
      aria-label={label}
      onToggle={(event) => {
        const open = event.newState === 'open';
        onOpenChange(open);
        if (open) event.currentTarget.querySelector<HTMLElement>('button')?.focus();
      }}
    >
      {children}
    </section>
  );
}

export function PopoverTitle({ popoverId, children }: { popoverId: string; children: ReactNode }) {
  return (
    <div className="popover-title">
      <span>{children}</span>
      <button type="button" className="link-btn" popoverTarget={popoverId} popoverTargetAction="hide">
        Close
      </button>
    </div>
  );
}
