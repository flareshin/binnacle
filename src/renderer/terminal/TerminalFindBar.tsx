import { useEffect, useRef } from 'react';
import { isImeKey } from '../chat/chatView.ts';
import type { FindStep } from './terminalFind.ts';

interface TerminalFindBarProps {
  query: string;
  hitText: string;
  canStep: boolean;
  focusSignal: number;
  onQuery: (query: string) => void;
  onStep: (step: FindStep) => void;
  onClose: () => void;
}

export function TerminalFindBar({ query, hitText, canStep, focusSignal, onQuery, onStep, onClose }: TerminalFindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSignal]);

  return (
    <div className="chat-find terminal-find" role="search">
      <input
        ref={inputRef}
        type="search"
        className="chat-find-input"
        aria-label="Find in terminal"
        placeholder="Find in terminal"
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
        {hitText}
      </span>
      <button type="button" className="icon-btn" aria-label="Previous result" disabled={!canStep} onClick={() => onStep(-1)}>
        ↑
      </button>
      <button type="button" className="icon-btn" aria-label="Next result" disabled={!canStep} onClick={() => onStep(1)}>
        ↓
      </button>
      <button type="button" className="icon-btn" aria-label="Close find" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
