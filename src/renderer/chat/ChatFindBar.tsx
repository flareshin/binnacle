import { useEffect, useRef } from 'react';
import { hitCountText } from './chatSearch.ts';
import { isImeKey } from './chatView.ts';

interface ChatFindBarProps {
  query: string;
  position: number;
  count: number;
  focusSignal: number;
  onQuery: (query: string) => void;
  onStep: (step: 1 | -1) => void;
  onClose: () => void;
}

export function ChatFindBar({ query, position, count, focusSignal, onQuery, onStep, onClose }: ChatFindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSignal]);

  return (
    <div className="chat-find" role="search">
      <input
        ref={inputRef}
        type="search"
        className="chat-find-input"
        aria-label="Find in chat"
        placeholder="Find in chat"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (isImeKey({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span className="chat-box-note" aria-live="polite">
        {query.trim() === '' ? '' : hitCountText(position, count)}
      </span>
      <button type="button" className="icon-btn" aria-label="Previous result" disabled={count === 0} onClick={() => onStep(-1)}>
        ↑
      </button>
      <button type="button" className="icon-btn" aria-label="Next result" disabled={count === 0} onClick={() => onStep(1)}>
        ↓
      </button>
      <button type="button" className="icon-btn" aria-label="Close find" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
