import { useEffect, useRef, useState } from 'react';
import {
  KEEL_DRIFT_BADGE,
  KEEL_LESS_BADGE,
  KEEL_README_COMMANDS,
  KEEL_UPDATE_COMMAND,
  type KeelInstallResult,
  type KeelUpdateView,
  type KeelRegistryView,
  type KeelSetupView,
  type KeelStatus,
} from '../../shared/keelSetup.ts';
import { clockTime } from '../state/gateText.ts';
import { initialFocus, Sheet } from './Sheet.tsx';

const STATUS_CLEAR_MS = 4000;
const REPEAT_MARK = ' ';

interface KeelSetupSheetProps {
  view: Extract<KeelSetupView, { state: 'read' }>;
  onInstall: () => Promise<KeelInstallResult>;
  onUpdate: () => Promise<KeelInstallResult>;
  onCopy: () => Promise<boolean>;
  onCheckAgain: () => Promise<unknown>;
  onDismiss: () => void;
}

export function KeelSetupSheet({ view, onInstall, onUpdate, onCopy, onCheckAgain, onDismiss }: KeelSetupSheetProps) {
  const [status, announce] = useStatusMessage();
  const everyCheckPassed = view.checks.every((check) => check.ok);
  const updateText = keelUpdateText(view.update, view.updateScriptAvailable);

  const update = async () => {
    const result = await onUpdate();
    announce(result.ok ? 'Terminal opened. When it finishes, start new sessions and press Check again.' : result.error);
  };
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
    <Sheet title={SHEET_TITLES[view.status]} onDismiss={onDismiss} dismissible>
      <p className="sheet-text">
        keel is optional but expected. {view.missing ? missingText(view.status, view.registry) : everyCheckPassed ? 'Every check below passed.' : 'keel runs, but a check below did not pass.'}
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
            {check.reported !== undefined && check.reported.length > 0 && (
              <>
                <span className="keel-check-detail">bin/link reported:</span>
                {check.reported.map((line, index) => (
                  <span className="keel-check-detail" key={index}>
                    {line}
                  </span>
                ))}
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="keel-checked">checked {clockTime(view.checkedAt)}</p>
      {!everyCheckPassed && (
        <>
          <p className="sheet-text">
            {view.installAvailable
              ? 'Install keel opens Terminal.app and runs the install script bundled with binnacle. It prints each command, skips steps already done and stops at the first failure.'
              : 'Install runs only from the packaged app. Copy the commands and run them in Terminal.app.'}{' '}
            {view.status === 'link_drift' && 'Install keel never passes --force or --adopt, so whatever bin/link refuses to overwrite stays as it is. '}
            These are the commands from keel&apos;s README:
          </p>
          <pre className="keel-commands">{KEEL_README_COMMANDS}</pre>
        </>
      )}
      {updateText !== null && (
        <p className="sheet-text" data-keel-update={view.update.kind}>
          {updateText}
        </p>
      )}
      <p className="keel-status" role="status">
        {status}
      </p>
      <div className="sheet-actions">
        {view.update.kind === 'available' && (
          <button type="button" className="btn-ui primary" disabled={!view.updateScriptAvailable} onClick={() => void update()}>
            Update keel
          </button>
        )}
        {!everyCheckPassed && (
          <>
            <button type="button" className="btn-ui primary" {...initialFocus(view.missing && view.installAvailable)} disabled={!view.installAvailable} onClick={() => void install()}>
              Install keel
            </button>
            <button type="button" className="btn-ui" onClick={() => void copy()}>
              Copy commands
            </button>
          </>
        )}
        <button type="button" className="btn-ui" onClick={() => void checkAgain()}>
          Check again
        </button>
        <button type="button" className="btn-ui" {...initialFocus(!view.missing || !view.installAvailable)} onClick={onDismiss}>
          {view.missing ? 'Continue without keel' : 'Close'}
        </button>
      </div>
    </Sheet>
  );
}

const SHEET_TITLES: Record<KeelStatus, string> = {
  installed: 'keel',
  not_installed: 'keel is not installed',
  link_drift: "keel's links have drifted",
};

function missingText(status: KeelStatus, registry: KeelRegistryView): string {
  const base =
    status === 'link_drift'
      ? 'bin/link --check reports drift, so keel hooks may not run. Run ~/git/keel/bin/link --check in your own terminal to see what changed; until it is clean binnacle treats keel as missing.'
      : 'Without it, sessions run without keel hooks.';
  if (registry.kind === 'none') return `${base} There is no gated-repos.tsv, so every repo runs and shows "${status === 'link_drift' ? KEEL_DRIFT_BADGE : KEEL_LESS_BADGE}".`;
  if (registry.kind === 'broken') return `${base} gated-repos.tsv cannot be used (${registry.detail}), so every repo is refused until keel is installed or the file is fixed.`;
  return `${base} The ${registry.count} repos listed in gated-repos.tsv are refused; other repos run.`;
}

const SHOWN_COMMIT_LENGTH = 10;

export function keelUpdateText(update: KeelUpdateView, scriptAvailable: boolean): string | null {
  if (update.kind === 'not_checked') return null;
  if (update.kind === 'checking') return 'Checking origin for a newer keel…';
  if (update.kind === 'unknown') return `Could not check for a newer keel (${update.detail}). This is not a sign that keel is up to date.`;
  const head = update.head.slice(0, SHOWN_COMMIT_LENGTH);
  if (update.kind === 'current') return `keel is at origin's latest commit (${head}).`;
  const how = scriptAvailable
    ? `Update keel opens Terminal.app and runs ${KEEL_UPDATE_COMMAND}, then brings the links up to date.`
    : `Run ${KEEL_UPDATE_COMMAND} in Terminal.app, then ~/git/keel/bin/link --check.`;
  return `A newer keel is on origin (${head} here, ${update.latest.slice(0, SHOWN_COMMIT_LENGTH)} there). ${how} Sessions already running keep the keel they started with; start new ones afterwards.`;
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
