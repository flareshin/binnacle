import { useState } from 'react';
import type { BinaryView, ChooseClaudeResult, ClaudeChoiceView, ClearClaudeChoiceResult } from '../../shared/ipc.ts';
import { ClaudeChoice } from './ClaudeChoice.tsx';

export const REQUIRED_BINARIES = ['claude'] as const;

export function missingRequiredBinaries(binaries: readonly BinaryView[]): BinaryView[] {
  return binaries.filter((binary) => (REQUIRED_BINARIES as readonly string[]).includes(binary.name) && binary.path === null);
}

export const SETUP_NEXT_STEP = 'Install it in one of these paths, then press Check again. binnacle does not look by itself while this screen is open.';

type ClaudeCheck = 'not_run' | 'running' | 'still_missing' | 'failed';

export const CLAUDE_CHECK_TEXT: Record<ClaudeCheck, string> = {
  not_run: '',
  running: 'Looking for claude…',
  still_missing: 'claude is still not in any of these paths.',
  failed: 'binnacle could not finish the check. Press Check again.',
};

interface SetupScreenProps {
  missing: BinaryView[];
  claudeChoice: ClaudeChoiceView;
  onChooseClaude: () => Promise<ChooseClaudeResult>;
  onClearClaudeChoice: () => Promise<ClearClaudeChoiceResult>;
  onCheckAgain: () => Promise<boolean>;
  onQuit: () => void;
}

export function SetupScreen({ missing, claudeChoice, onChooseClaude, onClearClaudeChoice, onCheckAgain, onQuit }: SetupScreenProps) {
  const [claudeCheck, setClaudeCheck] = useState<ClaudeCheck>('not_run');
  const checking = claudeCheck === 'running';
  const checkAgain = () => {
    setClaudeCheck('running');
    void onCheckAgain().then(
      (found) => setClaudeCheck(found ? 'not_run' : 'still_missing'),
      () => setClaudeCheck('failed'),
    );
  };
  return (
    <main className="setup-screen" aria-labelledby="setup-title">
      <h1 id="setup-title">Setup needed</h1>
      {missing.map((binary) => (
        <section className="setup-item" key={binary.name}>
          <h2>
            <code>{binary.name}</code> was not found
          </h2>
          <p>binnacle looks only in these paths:</p>
          <ul>
            {binary.searched.map((candidate) => (
              <li key={candidate}>
                <code>{candidate}</code>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p>{SETUP_NEXT_STEP}</p>
      <ClaudeChoice choice={claudeChoice} claudeInUse={null} onChoose={onChooseClaude} onClear={onClearClaudeChoice} />
      <p role="status">{CLAUDE_CHECK_TEXT[claudeCheck]}</p>
      <div className="setup-actions">
        <button type="button" className="btn-ui primary" aria-disabled={checking} onClick={checking ? undefined : checkAgain}>
          Check again
        </button>
        <button type="button" className="btn-ui" onClick={onQuit}>
          Quit binnacle
        </button>
      </div>
    </main>
  );
}
