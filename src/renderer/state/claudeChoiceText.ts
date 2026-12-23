import type { ChooseClaudeResult, ClaudeChoiceView, ClearClaudeChoiceResult } from '../../shared/ipc.ts';

export const CHOOSE_CLAUDE_LABEL = 'Choose claude…';
export const CLEAR_CLAUDE_CHOICE_LABEL = 'Use the usual paths';
export const CLAUDE_CHOICE_HINT = 'If claude is installed somewhere else, choose the file. binnacle asks macOS for it and runs only a file named claude.';
const NEXT_START = 'from its next start. Quit binnacle and open it again.';
const NEXT_CHECK = 'once you press Check again on the Setup needed screen.';

export function claudeChoiceNote(choice: ClaudeChoiceView, claudeInUse: string | null): string | null {
  if (choice.saved !== choice.atStart) {
    const applies = claudeInUse === null ? NEXT_CHECK : NEXT_START;
    return choice.saved === null ? `binnacle looks in the usual paths ${applies}` : `binnacle runs ${choice.saved} ${applies}`;
  }
  return choice.atStart !== null && claudeInUse !== choice.atStart ? `${choice.atStart} could not be run when binnacle started, so binnacle looked in the usual paths.` : null;
}

export function chooseClaudeRefusal(result: ChooseClaudeResult | ClearClaudeChoiceResult | null): string | null {
  return result !== null && result.status === 'refused' ? result.reason : null;
}
