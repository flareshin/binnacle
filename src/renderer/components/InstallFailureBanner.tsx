import { installFailureText } from '../state/updateText.ts';

export function InstallFailureBanner({ reason, onDismiss }: { reason: string; onDismiss: () => void }) {
  return (
    <div className="global-banner notice-banner">
      <span>{installFailureText(reason)}</span>
      <button type="button" className="link-btn" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
