import { createRef, useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react';
import { CHAT_PERMISSION_MODE } from '../../shared/chat.ts';
import type { AppMetrics, BinaryView, ChooseClaudeResult, ClaudeChoiceView, ClearClaudeChoiceResult, DataDirUse, LoginShellState } from '../../shared/ipc.ts';
import { THEME_CHOICES, THEME_LABELS } from '../../shared/menu.ts';
import {
  DEFAULT_PREFERENCES,
  TERMINAL_FONT_FAMILY_MAX_CHARS,
  TERMINAL_FONT_SIZE_RANGE,
  TERMINAL_SCROLLBACK_RANGE,
  EDITOR_CHOICES,
  editorLabel,
  type Preferences,
  type PreferencesPatch,
} from '../../shared/preferences.ts';
import type { UpdateView } from '../../shared/update.ts';
import { fontFamilyCommit, resetLabel, resetPress, savedFontButtonLabel, selectPatch, type SelectField } from '../state/preferencesSheet.ts';
import { checkNowDisabled, installFailureText, restartWarningText, updateStatusText } from '../state/updateText.ts';
import { ClaudeChoice } from './ClaudeChoice.tsx';
import { Sheet } from './Sheet.tsx';
import { Diagnostics } from './Diagnostics.tsx';
import { KvRow } from './KvRow.tsx';

interface PreferencesSheetProps {
  preferences: Preferences;
  binaries: BinaryView[];
  claudeChoice: ClaudeChoiceView;
  onChooseClaude: () => Promise<ChooseClaudeResult>;
  onClearClaudeChoice: () => Promise<ClearClaudeChoiceResult>;
  onChange: (patch: PreferencesPatch) => void;
  onDismiss: () => void;
  update: UpdateView | null;
  runningSessions: number;
  installFailure: string | null;
  onCheckNow: () => void;
  onRestartToUpdate: () => void;
  onDismissInstallFailure: () => void;
  loginShell: LoginShellState | null;
  dataDirs: readonly DataDirUse[];
  metrics: AppMetrics | null;
}

export function PreferencesSheet({ preferences, binaries, claudeChoice, onChooseClaude, onClearClaudeChoice, onChange, onDismiss, update, runningSessions, installFailure, onCheckNow, onRestartToUpdate, onDismissInstallFailure, loginShell, dataDirs, metrics }: PreferencesSheetProps) {
  const closeButton = createRef<HTMLButtonElement>();
  const claudeInUse = binaries.find((binary) => binary.name === 'claude')?.path ?? null;
  const fontField = createRef<FontFieldHandle>();
  const isDefault = Object.entries(DEFAULT_PREFERENCES).every(([name, value]) => preferences[name as keyof Preferences] === value);
  const changeSelect = (field: SelectField, optionValue: string) => {
    const patch = selectPatch(field, optionValue);
    if (patch !== null) onChange(patch);
  };

  return (
    <Sheet title="Settings" onDismiss={onDismiss} dismissible>
      <h2 className="sheet-section">Appearance &amp; terminal</h2>
      <div className="sheet-form preference-fields">
        <label className="field">
          <span>Theme</span>
          <select value={preferences.theme} onChange={(event) => changeSelect('theme', event.target.value)}>
            {THEME_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {THEME_LABELS[choice]}
              </option>
            ))}
          </select>
        </label>
        <FontFamilyField
          ref={fontField}
          family={preferences.terminalFontFamily}
          onCommit={(terminalFontFamily) => onChange({ terminalFontFamily })}
        />
        <label className="field">
          <span>Terminal font size</span>
          <select value={preferences.terminalFontSize} onChange={(event) => changeSelect('terminalFontSize', event.target.value)}>
            {FONT_SIZES.map((px) => (
              <option key={px} value={px}>
                {px} px
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Terminal scrollback</span>
          <select value={preferences.terminalScrollback} onChange={(event) => changeSelect('terminalScrollback', event.target.value)}>
            {scrollbackChoices(preferences.terminalScrollback).map((lines) => (
              <option key={lines} value={lines}>
                {lines.toLocaleString('en-US')} lines
              </option>
            ))}
          </select>
        </label>
        <label className="update-toggle">
          <input type="checkbox" checked={preferences.terminalScreenReader} onChange={(event) => onChange({ terminalScreenReader: event.target.checked })} />
          <span>Terminal screen reader support</span>
        </label>
        <p className="sheet-text">{SCREEN_READER_NOTE}</p>
      </div>
      <h2 className="sheet-section">Worktree</h2>
      <div className="sheet-form preference-fields">
        <label className="field">
          <span>Editor</span>
          <select value={preferences.editor} onChange={(event) => changeSelect('editor', event.target.value)}>
            {EDITOR_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {editorLabel(choice)}
              </option>
            ))}
          </select>
        </label>
        <p className="sheet-text">{EDITOR_NOTE}</p>
      </div>
      <h2 className="sheet-section">Notices</h2>
      <div className="sheet-form preference-fields">
        <label className="update-toggle">
          <input type="checkbox" checked={preferences.noticeSound} onChange={(event) => onChange({ noticeSound: event.target.checked })} />
          <span>Play a sound when a chat needs you while binnacle is in front</span>
        </label>
        <p className="sheet-text">{NOTICE_SOUND_NOTE}</p>
      </div>
      <h2 className="sheet-section">Updates</h2>
      <div className="sheet-form preference-fields">
        <label className="update-toggle">
          <input type="checkbox" checked={preferences.checkForUpdates} onChange={(event) => onChange({ checkForUpdates: event.target.checked })} />
          <span>Check for updates automatically</span>
        </label>
        {update && (
          <UpdateSection
            view={update}
            runningSessions={runningSessions}
            installFailure={installFailure}
            onCheckNow={onCheckNow}
            onRestartToUpdate={onRestartToUpdate}
            onDismissInstallFailure={onDismissInstallFailure}
          />
        )}
      </div>
      <Diagnostics loginShell={loginShell} dataDirs={dataDirs} metrics={metrics} />
      <h2 className="sheet-section">claude</h2>
      <KvRow label="in use">
        {claudeInUse ?? 'not found'}
      </KvRow>
      <ClaudeChoice choice={claudeChoice} claudeInUse={claudeInUse} onChoose={onChooseClaude} onClear={onClearClaudeChoice} />
      <h2 className="sheet-section">Fixed by binnacle</h2>
      <p className="sheet-text">An agent can edit files, so these are set in code and cannot be changed here.</p>
      {binaries.filter((binary) => binary.name !== 'claude').map((binary) => (
        <KvRow key={binary.name} label={binary.name} marked>
          {binary.path ?? 'not found'}
        </KvRow>
      ))}
      <KvRow label="chat permission mode" marked>
        {CHAT_PERMISSION_MODE}
      </KvRow>
      <div className="sheet-actions">
        <ResetButton
          disabled={isDefault}
          onReset={() => {
            closeButton.current?.focus();
            onChange({ ...DEFAULT_PREFERENCES });
            fontField.current?.showSaved(DEFAULT_PREFERENCES.terminalFontFamily);
          }}
        />
        <button ref={closeButton} type="button" className="btn-ui" onClick={onDismiss}>
          Close
        </button>
      </div>
    </Sheet>
  );
}

interface UpdateSectionProps {
  view: UpdateView;
  runningSessions: number;
  installFailure: string | null;
  onCheckNow: () => void;
  onRestartToUpdate: () => void;
  onDismissInstallFailure: () => void;
}

function UpdateSection({ view, runningSessions, installFailure, onCheckNow, onRestartToUpdate, onDismissInstallFailure }: UpdateSectionProps) {
  const warning = restartWarningText(runningSessions);
  return (
    <>
      <p className="sheet-text">binnacle {view.runningVersion}</p>
      <p className="sheet-text" role="status">
        {updateStatusText(view)}
      </p>
      {installFailure !== null && (
        <p className="sheet-text">
          {installFailureText(installFailure)}{' '}
          <button type="button" className="link-btn" onClick={onDismissInstallFailure}>
            Dismiss
          </button>
        </p>
      )}
      <div className="update-actions">
        <button type="button" className="btn-ui" disabled={checkNowDisabled(view.state)} onClick={onCheckNow}>
          Check Now
        </button>
        {view.state.phase === 'ready' && (
          <button type="button" className="btn-ui primary" onClick={onRestartToUpdate}>
            Restart to Update
          </button>
        )}
      </div>
      {view.state.phase === 'ready' && warning !== null && <p className="sheet-text">{warning}</p>}
      {view.state.phase === 'ready' && <p className="update-notes">{view.state.notes}</p>}
    </>
  );
}

function ResetButton({ disabled, onReset }: { disabled: boolean; onReset: () => void }) {
  const [armed, setArmed] = useState(false);
  const press = () => {
    const pressed = resetPress(armed);
    setArmed(pressed.armed);
    if (pressed.resets) onReset();
  };
  return (
    <button type="button" className="btn-ui" disabled={disabled} onBlur={() => setArmed(false)} onClick={press}>
      {resetLabel(armed)}
    </button>
  );
}

interface FontFieldHandle {
  showSaved: (family: string) => void;
}

function FontFamilyField({ family, onCommit, ref }: { family: string; onCommit: (family: string) => void; ref: Ref<FontFieldHandle> }) {
  const [draft, setDraft] = useState(family);
  const [rejected, setRejected] = useState(false);
  const [shownFamily, setShownFamily] = useState(family);
  const inputId = useId();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);

  const showSaved = (saved: string) => {
    setShownFamily(saved);
    setDraft(saved);
    setRejected(false);
  };
  if (shownFamily !== family) showSaved(family);
  useImperativeHandle(ref, () => ({ showSaved }));

  const commit = () => {
    const decision = fontFamilyCommit(draft, family);
    setRejected(decision.kind === 'rejected');
    if (decision.kind === 'save') onCommit(decision.family);
  };
  const commitOnEnter = (event: FormEvent) => {
    event.preventDefault();
    commit();
  };
  const showSavedAgain = () => {
    input.current?.focus();
    showSaved(family);
  };

  return (
    <form className="field" onSubmit={commitOnEnter}>
      <label htmlFor={inputId}>Terminal font</label>
      <input
        ref={input}
        id={inputId}
        value={draft}
        spellCheck={false}
        autoComplete="off"
        maxLength={TERMINAL_FONT_FAMILY_MAX_CHARS}
        aria-invalid={rejected}
        aria-describedby={hintId}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
      />
      <span id={hintId} className={rejected ? 'inline-error' : undefined} role={rejected ? 'alert' : undefined}>
        {rejected ? FONT_FAMILY_RULE : 'Applies on Enter or when you leave the field. A font that is not installed falls back to the system monospace font.'}
      </span>
      {rejected && (
        <button type="button" className="link-btn" onClick={showSavedAgain}>
          {savedFontButtonLabel(family)}
        </button>
      )}
    </form>
  );
}

const SCREEN_READER_NOTE = 'Lets VoiceOver read the text of each terminal. Applies to open terminals at once.';
const EDITOR_NOTE = 'Adds Open in <editor> beside Open in Terminal for the selected worktree. The editor may run tasks and extensions the folder configures, outside binnacle and keel.';
const NOTICE_SOUND_NOTE = 'A chat in a tab you are not looking at shows a notice in the window when it finishes a turn or needs a decision, and plays the system alert sound. An agent terminal does the same, but without the sound while its waiting is only estimated. While binnacle is not in front, macOS shows the notification and decides its sound.';

const FONT_FAMILY_RULE = `Use one installed font name: letters, digits, spaces, dots, hyphens and underscores, up to ${TERMINAL_FONT_FAMILY_MAX_CHARS} characters.`;

const FONT_SIZES = Array.from({ length: TERMINAL_FONT_SIZE_RANGE.max - TERMINAL_FONT_SIZE_RANGE.min + 1 }, (_, index) => TERMINAL_FONT_SIZE_RANGE.min + index);

const SCROLLBACK_PRESETS = [TERMINAL_SCROLLBACK_RANGE.min, 2000, 5000, 10_000, TERMINAL_SCROLLBACK_RANGE.max];

export function scrollbackChoices(current: number): number[] {
  return [...new Set([...SCROLLBACK_PRESETS, current])].sort((a, b) => a - b);
}
