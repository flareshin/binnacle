import { useRef, useState } from 'react';
import type { ChooseClaudeResult, ClaudeChoiceView, ClearClaudeChoiceResult } from '../../shared/ipc.ts';
import { CHOOSE_CLAUDE_LABEL, CLAUDE_CHOICE_HINT, CLEAR_CLAUDE_CHOICE_LABEL, chooseClaudeRefusal, claudeChoiceNote } from '../state/claudeChoiceText.ts';

interface ClaudeChoiceProps {
  choice: ClaudeChoiceView;
  claudeInUse: string | null;
  onChoose: () => Promise<ChooseClaudeResult>;
  onClear: () => Promise<ClearClaudeChoiceResult>;
}

export function ClaudeChoice({ choice, claudeInUse, onChoose, onClear }: ClaudeChoiceProps) {
  const [result, setResult] = useState<ChooseClaudeResult | ClearClaudeChoiceResult | null>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const refusal = chooseClaudeRefusal(result);
  const note = claudeChoiceNote(choice, claudeInUse);
  return (
    <div className="claude-choice">
      <p className="sheet-text">{CLAUDE_CHOICE_HINT}</p>
      <ClaudeChoiceMessages note={note} refusal={refusal} />
      <div className="claude-choice-actions">
        <button type="button" className="btn-ui" ref={chooseButton} onClick={() => void onChoose().then(setResult)}>
          {CHOOSE_CLAUDE_LABEL}
        </button>
        {choice.saved !== null && (
          <button
            type="button"
            className="btn-ui"
            onClick={() => {
              setResult(null);
              void onClear().then((cleared) => {
                if (cleared.status === 'refused') setResult(cleared);
                else chooseButton.current?.focus();
              });
            }}
          >
            {CLEAR_CLAUDE_CHOICE_LABEL}
          </button>
        )}
      </div>
    </div>
  );
}

export function ClaudeChoiceMessages({ note, refusal }: { note: string | null; refusal: string | null }) {
  return (
    <>
      {note !== null && (
        <p className="sheet-text" role="status">
          {note}
        </p>
      )}
      {refusal !== null && (
        <p className="sheet-text claude-choice-refusal" role="alert">
          {refusal}
        </p>
      )}
    </>
  );
}
