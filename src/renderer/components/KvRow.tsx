import type { ReactNode } from 'react';

export function KvRow({ label, marked = false, children }: { label: ReactNode; marked?: boolean; children: ReactNode }) {
  return (
    <div className="kv-row">
      <span className="kv-k">
        {marked && (
          <>
            <span className="neutral-mark" aria-hidden="true">◇</span>{' '}
          </>
        )}
        {label}
      </span>
      <span className="kv-v">{children}</span>
    </div>
  );
}
