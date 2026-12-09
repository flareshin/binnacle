import { UNSEEN_MARK } from '../state/attention.ts';
import { tip } from './Tooltip.tsx';

export function UnseenMark({ unseen, tipText }: { unseen: boolean; tipText: string }) {
  if (!unseen) return <span className="unseen-mark" aria-hidden="true" />;
  return (
    <span className="unseen-mark" {...tip(tipText)} aria-hidden="true">
      {UNSEEN_MARK}
    </span>
  );
}
