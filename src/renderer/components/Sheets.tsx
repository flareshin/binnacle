import { settingsCommandUse } from '../../shared/settingsCommand.ts';
import { useEffect, useRef, useState } from 'react';
import { type BaseBranchList, type CloseHold, type DataDirUse, type BinnacleApi, type IgnoredFilesSeen, type LoginShellView, type ProjectView, type SessionView, type StoppingSession, type WorktreeRemovalPlan, type WorktreeView } from '../../shared/ipc.ts';
import { MAX_CHAT_MESSAGE_CHARS } from '../../shared/chat.ts';
import { BRANCH_NAME_RULE, isBranchName, notListedBasesText } from '../../shared/refName.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';
import { includePlanText, unlistedIncludedText, type IncludePlan } from '../../shared/worktreeInclude.ts';
import { IGNORED_CHANGED_ERROR, REMOVE_AWAITS_BOX, addedIgnoredPaths, changedFilesMessage, ignoredAcceptLabel, ignoredFilesText, ignoredListChanged, ignoredToConfirm, removalNameShown, seenIgnoredToken, unlistedChangedFilesText, unlistedIgnoredText, worktreeFolderPreview } from '../../shared/worktreeFolder.ts';
import { DATA_DIR_PURPOSE, unsetDataDirText } from '../state/dataDirs.ts';
import { FIRST_MESSAGE_LABEL, FIRST_MESSAGE_NOTE, newWorktreeBlocked, newWorktreeBranchName, takenBranchNames } from '../state/newTask.ts';
import { readShellHolds, rereadShellHold } from '../state/shellHoldReread.ts';
import { closeTabReasonAfterReread, closeTabReasonShown, closeTabText, type CloseTabReason, goneWorktreeRemovalText, NO_BASE_TEXT, projectRemovalText, startingBase, stoppingSessionText, worktreeActionLabel, worktreeRemovalText } from '../state/sheetText.ts';
import { focusInitial, focusInitialAround, initialFocus, Sheet } from './Sheet.tsx';
import { worktreeName } from '../../shared/worktreeName.ts';
import { KvRow } from './KvRow.tsx';

interface DataDirsSheetProps {
  recheck?: boolean;
  loginShell: LoginShellView;
  dataDirs: DataDirUse[];
  onUse: () => void;
  onQuit: () => void;
}

export function DataDirsSheet({ recheck, loginShell, dataDirs, onUse, onQuit }: DataDirsSheetProps) {
  return (
    <Sheet title="Confirm the data directories" onDismiss={() => {}} dismissible={false}>
      <p className="sheet-text">
        binnacle passes these to every session. They come from the login shell {loginShell.shell}, whose startup files any program can edit, so check that each one is a folder you expect before you continue.
      </p>
      {loginShell.status === 'failed' && (
        <KvRow label="login shell read failed">
          {loginShell.error}
        </KvRow>
      )}
      <p className="sheet-text">
        {recheck && 'The paths changed or the previous confirmation could not be verified. '}
        macOS may ask for Keychain access to remember this choice. If saving fails, confirm again next time.
      </p>
      {dataDirs.map((use) => (
        <div className="kv-row kv-row-noted" key={use.name}>
          <span className="kv-k">
            <span className="neutral-mark" aria-hidden="true">◇</span> {use.name}
          </span>
          <span className="kv-v">
            {use.used ?? unsetDataDirText(use.name, use.dropped)}
            {use.dropped !== null && <span className="kv-dropped"> (dropped {use.dropped}: not an absolute path)</span>}
          </span>
          <span className="kv-purpose">{DATA_DIR_PURPOSE[use.name]}</span>
        </div>
      ))}
      <div className="sheet-actions">
        <button type="button" className="btn-ui" onClick={onQuit}>
          Quit
        </button>
        <button type="button" className="btn-ui primary" {...initialFocus()} onClick={onUse}>
          Use these
        </button>
      </div>
    </Sheet>
  );
}

const PLUGIN_DIRS_SEPARATOR = ':';
const BLANK_PLUGIN_DIR = '(blank entry)';

export const PLUGIN_DIRS_MEANING = 'Claude Code loads each folder in this value as a plugin in every session.';

export function PluginDirsSheet({ file, value, onReview, onClose }: { file: string; value: string; onReview: () => void; onClose: () => void }) {
  return (
    <Sheet title="Confirm CLAUDE_CODE_PLUGIN_DIRS" onDismiss={onClose} dismissible>
      <p className="sheet-text">
        {PLUGIN_DIRS_MEANING} Sessions stay refused until you confirm this value in the confirmation window. An agent can edit settings files, so check it is yours.
      </p>
      <KvRow label="file" marked>
        {file}
      </KvRow>
      <div className="kv-row">
        <span className="kv-k">
          <span className="neutral-mark" aria-hidden="true">◇</span> CLAUDE_CODE_PLUGIN_DIRS
        </span>
        <ul className="kv-v kv-lines">
          {value.split(PLUGIN_DIRS_SEPARATOR).map((dir, index) => (
            <li className="kv-line" key={index}>
              {dir.trim() === '' ? BLANK_PLUGIN_DIR : dir}
            </li>
          ))}
        </ul>
      </div>
      <ReviewActions onClose={onClose} onReview={onReview} />
    </Sheet>
  );
}

interface CredentialHelperSheetProps {
  file: string;
  settingKey: string;
  digestPrefix: string;
  onReview: () => void;
  onClose: () => void;
}

export function CredentialHelperSheet({ file, settingKey, digestPrefix, onReview, onClose }: CredentialHelperSheetProps) {
  return (
    <Sheet title={`Confirm ${settingKey}`} onDismiss={onClose} dismissible>
      <p className="sheet-text">
        {settingsCommandUse(settingKey)} Sessions stay refused until you confirm it. binnacle shows the command in full only in the confirmation window, and
        will not pin a value that contains a credential. An agent can edit settings files, so check it is yours.
      </p>
      <KvRow label="file" marked>
        {file}
      </KvRow>
      <KvRow label="SHA-256" marked>
        {digestPrefix}…
      </KvRow>
      <ReviewActions onClose={onClose} onReview={onReview} />
    </Sheet>
  );
}

function baseSourceLabel(bases: Extract<BaseBranchList, { ok: true }>): string {
  if (bases.fetchFailed !== null) return `(${bases.source}, not fetched: ${bases.fetchFailed})`;
  return bases.source === 'local' ? '(local, no remote)' : '(fetched remote)';
}

export function BaseBranchField({ bases, value, onChange }: { bases: Extract<BaseBranchList, { ok: true }>; value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      <span>Base branch {baseSourceLabel(bases)}</span>
      {bases.bases.length === 0 ? (
        <span className="inline-error">{NO_BASE_TEXT}</span>
      ) : (
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {bases.bases.map((name) => (
            <option key={name} value={name}>
              {withUnseenEscaped(name)}
            </option>
          ))}
        </select>
      )}
      {bases.notListed > 0 && <span className="field-note">{notListedBasesText(bases.notListed, bases.source)}</span>}
    </label>
  );
}

interface NewWorktreeSheetProps {
  api: BinnacleApi;
  project: ProjectView;
  firstMessageRefusal: (message: string) => string | null;
  onCreated: (branch: string, firstMessage: string) => void;
  onDone: () => void;
}

export function NewWorktreeSheet({ api, project, firstMessageRefusal, onCreated, onDone }: NewWorktreeSheetProps) {
  const [bases, setBases] = useState<BaseBranchList | null>(null);
  const [basesAttempt, setBasesAttempt] = useState(0);
  const [base, setBase] = useState('');
  const [typedBranch, setTypedBranch] = useState<string | null>(null);
  const [firstMessage, setFirstMessage] = useState('');
  const focusedAtCreate = useRef<Element | null>(null);
  const [openedAt] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void readBases(api, project.id).then((listed) => {
      if (!current) return;
      setBases(listed);
      if (listed.ok) setBase(startingBase(listed));
    });
    return () => {
      current = false;
    };
  }, [api, project.id, basesAttempt]);

  const listBasesAgain = () => {
    setBases(null);
    setBasesAttempt((attempt) => attempt + 1);
  };

  useEffect(() => {
    if (busy || error === null || document.activeElement !== document.body) return;
    if (focusedAtCreate.current instanceof HTMLElement) focusedAtCreate.current.focus();
  }, [busy, error]);

  const taken = takenBranchNames(project.worktrees.map((worktree) => worktree.branch), bases?.ok ? bases.bases : []);
  const branch = typedBranch ?? newWorktreeBranchName(firstMessage, openedAt, taken);
  const branchName = branch.trim();
  const editBranch = (value: string) => {
    setTypedBranch(value);
    setError(null);
  };
  const chatRefusal = firstMessageRefusal(firstMessage);
  const blocked = newWorktreeBlocked(branchName, base, chatRefusal);

  const create = async () => {
    if (busy || blocked) return;
    focusedAtCreate.current = document.activeElement;
    setBusy(true);
    const result = await api.createWorktree(project.id, base, branchName).catch(() => NOT_FINISHED);
    setBusy(false);
    if (result.ok) onCreated(branchName, firstMessage);
    else setError(result.error);
  };

  return (
    <Sheet title={`New worktree · ${project.name}`} onDismiss={onDone} dismissible={!busy}>
      <form
        className="sheet-form"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <fieldset className="sheet-form worktree-fields" disabled={busy}>
          <FirstMessageField value={firstMessage} refusal={chatRefusal} focused onChange={setFirstMessage} onSubmitShortcut={(form) => form?.requestSubmit()} />
          {bases?.ok ? <BaseBranchField bases={bases} value={base} onChange={setBase} /> : <BasesNotListed error={bases?.error ?? null} onListAgain={listBasesAgain} />}
          <BranchNameField value={branch} onChange={editBranch} />
        </fieldset>
        <div className="field">
          <span>Folder</span>
          <code className="folder-preview">{worktreeFolderPreview(project.root, branchName)}</code>
        </div>
        {bases?.ok && <IncludedFilesNote plan={bases.included} />}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="sheet-actions">
          <button type="button" className="btn-ui" {...heldWhile(busy, onDone)}>
            Cancel
          </button>
          <button type="submit" className="btn-ui primary" {...submitHeldWhile(busy, blocked)}>
            {worktreeActionLabel('create', busy)}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

export function BasesNotListed({ error, onListAgain }: { error: string | null; onListAgain: () => void }) {
  return (
    <div className="field">
      <span>Base branch</span>
      {error === null ? (
        <span className="field-note" role="status">
          Fetching branches…
        </span>
      ) : (
        <>
          <span className="inline-error" role="alert">
            {error}
          </span>
          <button
            type="button"
            className="btn-ui read-again"
            onClick={(event) => {
              focusInitialAround(event.currentTarget);
              onListAgain();
            }}
          >
            Try again
          </button>
        </>
      )}
    </div>
  );
}

interface FirstMessageFieldProps {
  value: string;
  refusal: string | null;
  focused?: boolean;
  onChange: (value: string) => void;
  onSubmitShortcut?: (form: HTMLFormElement | null) => void;
}

export function FirstMessageField({ value, refusal, focused = false, onChange, onSubmitShortcut }: FirstMessageFieldProps) {
  return (
    <label className="field">
      <span>{FIRST_MESSAGE_LABEL}</span>
      <textarea
        value={value}
        rows={3}
        maxLength={MAX_CHAT_MESSAGE_CHARS}
        {...initialFocus(focused)}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (!isSubmitShortcut(event) || onSubmitShortcut === undefined) return;
          event.preventDefault();
          onSubmitShortcut(event.currentTarget.form);
        }}
      />
      <span className="field-note">{FIRST_MESSAGE_NOTE}</span>
      {refusal !== null && (
        <p className="inline-error" role="alert">
          {refusal}
        </p>
      )}
    </label>
  );
}

export function BranchNameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const name = value.trim();
  const breaksRule = name !== '' && !isBranchName(name);
  return (
    <label className="field">
      <span>New branch name</span>
      <input value={value} spellCheck={false} aria-invalid={breaksRule} onChange={(event) => onChange(event.target.value)} />
      {breaksRule && <span className="inline-error">{BRANCH_NAME_RULE}</span>}
    </label>
  );
}

export function isSubmitShortcut(press: { key: string; metaKey: boolean; nativeEvent: { isComposing: boolean } }): boolean {
  return press.key === 'Enter' && press.metaKey && !press.nativeEvent.isComposing;
}

const keepShownPlan = () => undefined;

const ADDED_IGNORED_MARK = 'new';

const NOT_FINISHED = { ok: false, error: 'binnacle could not finish this. Close the sheet and try again.' } as const;

export const BASES_NOT_LISTED = 'binnacle could not list the branches.';

export function readBases(api: Pick<BinnacleApi, 'listBases'>, projectId: string): Promise<BaseBranchList> {
  return api.listBases(projectId).catch(() => ({ ok: false, error: BASES_NOT_LISTED }));
}

export function readRemovalPlan(api: Pick<BinnacleApi, 'removalPlan'>, worktreeId: string): Promise<WorktreeRemovalPlan> {
  return api.removalPlan(worktreeId).catch(() => NOT_FINISHED);
}

export function submitHeldWhile(busy: boolean, blocked: boolean): { 'aria-disabled': true } | { disabled: boolean } {
  return busy ? { 'aria-disabled': true } : { disabled: blocked };
}

export function heldWhile(busy: boolean, onDone: () => void): { 'aria-disabled'?: true; onClick: (() => void) | undefined } {
  return busy ? { 'aria-disabled': true, onClick: undefined } : { onClick: onDone };
}

export function refusalBesidePlan(plan: WorktreeRemovalPlan, refusal: string): string | null {
  if (!plan.ok) return plan.error === refusal ? null : refusal;
  return plan.changedFiles > 0 ? null : refusal;
}

export function RemoveWorktreeSheet({ api, worktree, onRemoved, onDone }: { api: BinnacleApi; worktree: WorktreeView; onRemoved: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<WorktreeRemovalPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ignoredAccepted, setIgnoredAccepted] = useState(false);
  const [ignoredChanged, setIgnoredChanged] = useState(false);
  const [addedIgnored, setAddedIgnored] = useState<readonly string[]>([]);
  const name = worktreeName(worktree);
  const ignored = error === null ? ignoredToConfirm(plan) : null;

  useEffect(() => {
    let current = true;
    void readRemovalPlan(api, worktree.id).then((loaded) => current && setPlan(loaded));
    return () => {
      current = false;
    };
  }, [api, worktree.id]);

  useEffect(() => {
    if (busy || plan === null) return;
    let current = true;
    const showReread = (reread: WorktreeRemovalPlan) => {
      if (!current) return;
      setPlan(reread);
      if (!ignoredListChanged(plan, reread)) return;
      setIgnoredAccepted(false);
      setIgnoredChanged(true);
      setAddedIgnored(addedIgnoredPaths(plan, reread));
    };
    const reread = () => void api.removalPlan(worktree.id).then(showReread, keepShownPlan);
    window.addEventListener('focus', reread);
    return () => {
      current = false;
      window.removeEventListener('focus', reread);
    };
  }, [api, worktree.id, plan, busy]);

  const remove = async () => {
    const sheet = document.activeElement?.closest('dialog') ?? null;
    setBusy(true);
    if (sheet !== null) focusInitial(sheet);
    const result = await api.removeWorktree(worktree.id, seenIgnoredToken(plan)).catch(() => NOT_FINISHED);
    if (result.ok) {
      setBusy(false);
      onRemoved();
      return;
    }
    const planNow = await api.removalPlan(worktree.id).catch(() => NOT_FINISHED);
    setBusy(false);
    setPlan(planNow);
    setIgnoredAccepted(false);
    const listChanged = 'ignoredChanged' in result && result.ignoredChanged === true;
    setIgnoredChanged(listChanged);
    setAddedIgnored(listChanged ? addedIgnoredPaths(plan, planNow) : []);
    setError(listChanged ? null : refusalBesidePlan(planNow, result.error));
  };

  return (
    <Sheet title={`Remove worktree · ${name}`} onDismiss={onDone} dismissible={!busy}>
      <RemovalPlanText worktree={worktree} plan={plan} error={error} readHold={api.sessionHold} />
      {ignored !== null && <IgnoredFilesConfirm ignored={ignored} changed={ignoredChanged} added={addedIgnored} accepted={ignoredAccepted} busy={busy} onAccept={setIgnoredAccepted} />}
      <RemovalActions plan={plan} error={error} busy={busy} ignoredAccepted={ignoredAccepted} remove={remove} onDone={onDone} />
    </Sheet>
  );
}

interface RemovalActionsProps {
  plan: WorktreeRemovalPlan | null;
  error: string | null;
  busy: boolean;
  ignoredAccepted: boolean;
  remove: () => Promise<void>;
  onDone: () => void;
}

export function RemovalActions({ plan, error, busy, ignoredAccepted, remove, onDone }: RemovalActionsProps) {
  const blocked = plan === null || !plan.ok || plan.changedFiles > 0 || error !== null;
  const awaitsIgnored = ignoredToConfirm(plan) !== null && !ignoredAccepted;
  return (
    <div className="sheet-actions">
      {!blocked && awaitsIgnored && <span className="sheet-actions-note">{REMOVE_AWAITS_BOX}</span>}
      <button type="button" className="btn-ui" {...initialFocus()} {...heldWhile(busy, onDone)}>
        {blocked ? 'Close' : 'Cancel'}
      </button>
      {!blocked && (
        <button type="button" className="btn-ui danger" disabled={busy || awaitsIgnored} onClick={() => void remove()}>
          {worktreeActionLabel('remove', busy)}
        </button>
      )}
    </div>
  );
}

export function IncludedFilesNote({ plan }: { plan: IncludePlan | null }) {
  if (plan === null) return null;
  if (plan.kind === 'refused') return <p className="sheet-text included-files">{plan.reason}</p>;
  const unlisted = unlistedIncludedText(plan.count, plan.paths.length);
  return (
    <div className="sheet-text included-files">
      <p>{includePlanText(plan.count)}</p>
      <ul className="mono changed-paths" aria-label="Files copied into the new worktree">
        {plan.paths.map((includedPath) => (
          <li key={includedPath}>{removalNameShown(includedPath)}</li>
        ))}
        {unlisted !== null && <li className="changed-paths-more">{unlisted}</li>}
      </ul>
    </div>
  );
}

interface IgnoredFilesConfirmProps {
  ignored: IgnoredFilesSeen;
  changed: boolean;
  added?: readonly string[];
  accepted: boolean;
  busy: boolean;
  onAccept: (accepted: boolean) => void;
}

export function IgnoredFilesConfirm({ ignored, changed, added = [], accepted, busy, onAccept }: IgnoredFilesConfirmProps) {
  const unlisted = unlistedIgnoredText(ignored.count, ignored.paths.length, ignored.countCut);
  return (
    <div className="sheet-text ignored-files">
      {changed && !accepted && (
        <p className="inline-error" role="alert">
          {IGNORED_CHANGED_ERROR}
        </p>
      )}
      <p>{ignoredFilesText(ignored.count, ignored.countCut)}</p>
      <ul className="mono changed-paths" aria-label="Git-ignored files">
        {ignored.paths.map((ignoredPath) => (
          <li key={ignoredPath}>
            {removalNameShown(ignoredPath)}
            {added.includes(ignoredPath) && <span className="changed-paths-new"> {ADDED_IGNORED_MARK}</span>}
          </li>
        ))}
        {unlisted !== null && <li className="changed-paths-more">{unlisted}</li>}
      </ul>
      <label className="update-toggle">
        <input type="checkbox" checked={accepted} disabled={busy} onChange={(event) => onAccept(event.target.checked)} />
        <span>{ignoredAcceptLabel(ignored.count, ignored.paths.length, ignored.countCut)}</span>
      </label>
    </div>
  );
}

type ShellHoldReader = (sessionId: string) => Promise<CloseHold | null>;

export function RemovalPlanText({ worktree, plan, error, readHold }: { worktree: WorktreeView; plan: WorktreeRemovalPlan | null; error: string | null; readHold?: ShellHoldReader }) {
  return (
    <>
      <p className="sheet-text mono">{worktree.path}</p>
      {plan === null && <p className="sheet-text">Reading the worktree status…</p>}
      {plan !== null && !plan.ok && <p className="inline-error" role="alert">{plan.error}</p>}
      {plan?.ok && plan.changedFiles > 0 && (
        <p className="inline-error" role="alert">
          {changedFilesMessage(plan.changedFiles)}
        </p>
      )}
      {plan?.ok && plan.changedPaths.length > 0 && (
        <ul className="sheet-text mono changed-paths" aria-label="Changed files">
          {plan.changedPaths.map((changedPath) => (
            <li key={changedPath}>{removalNameShown(changedPath)}</li>
          ))}
          {unlistedChangedFilesText(plan.changedFiles, plan.changedPaths.length) !== null && <li className="changed-paths-more">{unlistedChangedFilesText(plan.changedFiles, plan.changedPaths.length)}</li>}
        </ul>
      )}
      {plan?.ok && plan.changedFiles === 0 && error === null && (
        <>
          <p className="sheet-text">{plan.folderGone ? goneWorktreeRemovalText(worktree.branch) : worktreeRemovalText(worktree.branch)}</p>
          {plan.runningSessions.length > 0 && <StoppingSessions sessions={plan.runningSessions} readHold={readHold} />}
        </>
      )}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </>
  );
}

const NO_SHELL_HOLDS: ReadonlyMap<string, CloseHold> = new Map();

function useShellHolds(sessions: readonly StoppingSession[], readHold: ShellHoldReader | undefined): ReadonlyMap<string, CloseHold> {
  const [holds, setHolds] = useState(NO_SHELL_HOLDS);
  const idList = sessions.map((session) => session.id).join(' ');
  useEffect(() => {
    if (readHold === undefined || idList === '') return;
    return readShellHolds(idList.split(' '), readHold, (sessionId, hold) => setHolds((known) => new Map(known).set(sessionId, hold)));
  }, [idList, readHold]);
  return holds;
}

function StoppingSessions({ sessions, readHold }: { sessions: readonly StoppingSession[]; readHold: ShellHoldReader | undefined }) {
  const holds = useShellHolds(sessions, readHold);
  return (
    <div className="sheet-text">
      These sessions stop first:
      <ul className="stopping-sessions">
        {sessions.map((session) => (
          <li key={session.id}>{stoppingSessionText(session.label, holds.get(session.id) ?? null)}</li>
        ))}
      </ul>
    </div>
  );
}

interface RemoveProjectSheetProps {
  project: ProjectView;
  runningSessions: StoppingSession[];
  archivedCount: number;
  onRemove: () => void;
  onDone: () => void;
  readHold?: ShellHoldReader;
}

export function RemoveProjectSheet({ project, runningSessions, archivedCount, onRemove, onDone, readHold }: RemoveProjectSheetProps) {
  return (
    <Sheet title={`Remove project · ${project.name}`} onDismiss={onDone}>
      <p className="sheet-text">{projectRemovalText(archivedCount)}</p>
      <p className="sheet-text mono">{project.root}</p>
      {runningSessions.length > 0 && <StoppingSessions sessions={runningSessions} readHold={readHold} />}
      <div className="sheet-actions">
        <button type="button" className="btn-ui" {...initialFocus()} onClick={onDone}>
          Cancel
        </button>
        <button type="button" className="btn-ui danger" onClick={onRemove}>
          Remove from list
        </button>
      </div>
    </Sheet>
  );
}

function useShellHoldReread(sessionId: string, opened: CloseTabReason, readHold: ShellHoldReader | undefined): CloseTabReason {
  const [reread, setReread] = useState(opened);
  useEffect(() => {
    if (typeof opened === 'string' || readHold === undefined) return;
    return rereadShellHold(() => readHold(sessionId), (hold) => setReread(closeTabReasonAfterReread(hold)));
  }, [sessionId, opened, readHold]);
  return reread;
}

interface CloseTabSheetProps {
  session: SessionView;
  reason: CloseTabReason;
  onClose: () => void;
  onDone: () => void;
  readHold?: ShellHoldReader;
  shellIsOpen?: boolean;
}

export function CloseTabSheet({ session, reason, onClose, onDone, readHold, shellIsOpen = true }: CloseTabSheetProps) {
  const shown = closeTabReasonShown(useShellHoldReread(session.id, reason, readHold), shellIsOpen);
  return (
    <Sheet title={`Close tab · ${session.label}`} onDismiss={onDone}>
      <p className="sheet-text">{closeTabText(session.label, shown)}</p>
      <div className="sheet-actions">
        <button type="button" className="btn-ui" {...initialFocus()} onClick={onDone}>
          Cancel
        </button>
        <button type="button" className="btn-ui danger" onClick={onClose}>
          Close Tab
        </button>
      </div>
    </Sheet>
  );
}

function ReviewActions({ onClose, onReview }: { onClose: () => void; onReview: () => void }) {
  return (
    <div className="sheet-actions">
      <button type="button" className="btn-ui" onClick={onClose}>
        Not now
      </button>
      <button type="button" className="btn-ui primary" onClick={onReview}>
        Review in confirmation window…
      </button>
    </div>
  );
}
