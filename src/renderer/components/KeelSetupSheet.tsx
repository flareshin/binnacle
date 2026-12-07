import { useEffect, useRef, useState } from 'react';
import { KEEL_README_COMMANDS, type KeelInstallResult, type KeelRegistryView, type KeelSetupView } from '../../shared/keelSetup.ts';
import { Sheet } from './Sheet.tsx';

const STATUS_CLEAR_MS = 4000;
const REPEAT_MARK = ' ';

interface KeelSetupSheetProps {
  view: Extract<KeelSetupView, { state: 'read' }>;
  onInstall: () => Promise<KeelInstallResult>;
  onCopy: () => Promise<boolean>;
  onCheckAgain: () => Promise<unknown>;
  onDismiss: () => void;
}

export function KeelSetupSheet({ view, onInstall, onCopy, onCheckAgain, onDismiss }: KeelSetupSheetProps) {
  const [status, announce] = useStatusMessage();

  const install = async () => {
    const result = await onInstall();
    announce(result.ok ? 'Terminal opened. Follow the steps there, then press Check again.' : result.error);
  };
  const copy = async () => announce((await onCopy()) ? 'Copied' : 'Copy failed');
  const checkAgain = async () => {
    announce('Checking…');
    await onCheckAgain();
    announce('Checked');
  };

  return (
    <Sheet title={view.missing ? 'keel is not installed' : 'keel'} onDismiss={onDismiss} dismissible>
      <p className="sheet-text">
        keel is optional but expected. {view.missing ? missingText(view.registry) : 'Every check below passed.'}
      </p>
      <ul className="keel-checks" aria-label="keel checks">
        {view.checks.map((check) => (
          <li className="keel-check" data-check={check.id} data-state={check.ok ? 'pass' : 'missing'} key={check.id}>
            <span className="keel-check-mark" aria-hidden="true">
              {check.ok ? '◇' : '!'}
            </span>
            <span className="keel-check-label">{check.label}</span>
            <span className="keel-check-state">{check.ok ? 'pass' : 'missing'}</span>
            <span className="keel-check-detail">{check.detail}</span>
          </li>
        ))}
      </ul>
      <p className="sheet-text">
        {view.installAvailable
          ? 'Install keel opens Terminal.app and runs the install script bundled with binnacle. It prints each command, skips steps already done and stops at the first failure.'
          : 'Install runs only from the packaged app. Copy the commands and run them in Terminal.app.'}{' '}
        These are the commands from keel&apos;s README:
      </p>
      <pre className="keel-commands">{KEEL_README_COMMANDS}</pre>
      <p className="keel-status" role="status">
        {status}
      </p>
      <div className="sheet-actions">
        <button type="button" className="btn-ui primary" autoFocus={view.missing && view.installAvailable} disabled={!view.installAvailable} onClick={() => void install()}>
          Install keel
        </button>
        <button type="button" className="btn-ui" onClick={() => void copy()}>
          Copy commands
        </button>
        <button type="button" className="btn-ui" onClick={() => void checkAgain()}>
          Check again
        </button>
        <button type="button" className="btn-ui" autoFocus={!view.missing || !view.installAvailable} onClick={onDismiss}>
          {view.missing ? 'Continue without keel' : 'Close'}
        </button>
      </div>
    </Sheet>
  );
}

function missingText(registry: KeelRegistryView): string {
  const base = 'Without it, sessions run without keel hooks.';
  if (registry.kind === 'none') return `${base} There is no gated-repos.tsv, so every repo runs and shows "ungated (keel not installed)".`;
  if (registry.kind === 'broken') return `${base} gated-repos.tsv cannot be used (${registry.detail}), so every repo is refused until keel is installed or the file is fixed.`;
  return `${base} The ${registry.count} repos listed in gated-repos.tsv are refused; other repos run.`;
}

function useStatusMessage(): [string, (message: string) => void] {
  const [status, setStatus] = useState('');
  const last = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const announce = (message: string) => {
    const shown = message === last.current ? message + REPEAT_MARK : message;
    last.current = shown;
    clearTimeout(timer.current);
    setStatus(shown);
    timer.current = setTimeout(() => setStatus(''), STATUS_CLEAR_MS);
  };
  return [status, announce];
}
