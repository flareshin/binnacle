import { useId } from 'react';
import { authChipView, type ChatAuth } from '../../shared/auth.ts';

export function AuthChip({ auth }: { auth: ChatAuth }) {
  const popoverId = useId();
  const view = authChipView(auth);
  return (
    <>
      <button type="button" className={`tb-chip auth-chip ${view.warning === null ? '' : 'warn'}`} popoverTarget={popoverId}>
        {view.text}
      </button>
      <section id={popoverId} popover="auto" className="auth-popover" aria-label="Claude sign-in">
        <div className="popover-title">
          <span>Claude sign-in · as claude reports it</span>
        </div>
        {view.warning !== null && <p className="auth-warning">{view.warning}</p>}
        <AuthRow label="account" value={auth.email} />
        <AuthRow label="plan" value={auth.subscriptionType} />
        <AuthRow label="provider" value={auth.apiProvider} />
        <AuthRow label="token source" value={auth.tokenSource} />
        <AuthRow label="key source" value={auth.apiKeySource} />
      </section>
    </>
  );
}

function AuthRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="kv-row">
      <span className="kv-k">{label}</span>
      <span className="kv-v">{value ?? '—'}</span>
    </div>
  );
}
