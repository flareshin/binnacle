import { useId, useState } from 'react';
import { authChipView, type ChatAuth } from '../../shared/auth.ts';
import { ChipPopover, PopoverTitle } from './ChipPopover.tsx';
import { KvRow } from './KvRow.tsx';

export function AuthChip({ auth }: { auth: ChatAuth }) {
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const view = authChipView(auth);
  return (
    <>
      <button type="button" className={`tb-chip auth-chip ${view.warning === null ? '' : 'warn'}`} aria-expanded={open} popoverTarget={popoverId}>
        {view.text}
      </button>
      <ChipPopover id={popoverId} label="Claude sign-in" className="popover auth-popover" onOpenChange={setOpen}>
        <PopoverTitle popoverId={popoverId}>Claude sign-in · as claude reports it</PopoverTitle>
        {view.warning !== null && <p className="auth-warning">{view.warning}</p>}
        <AuthRow label="account" value={auth.email} />
        <AuthRow label="plan" value={auth.subscriptionType} />
        <AuthRow label="provider" value={auth.apiProvider} />
        <AuthRow label="token source" value={auth.tokenSource} />
        <AuthRow label="key source" value={auth.apiKeySource} />
      </ChipPopover>
    </>
  );
}

function AuthRow({ label, value }: { label: string; value: string | null }) {
  return (
    <KvRow label={label}>
      {value ?? '—'}
    </KvRow>
  );
}
