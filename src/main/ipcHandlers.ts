import { isArtifactFilter, isArtifactId, isRenderWidthHint, type ArtifactContent, type ArtifactList, type ArtifactPicture } from '../shared/artifacts.ts';
import type { WorktreeFiles } from '../shared/worktreeFiles.ts';
import { isIgnoredToken } from '../shared/worktreeFolder.ts';
import { isChatRequestId, isChatSend, isEffortLevel, isModelValue, isPermissionChoice, isQueuedChoice, isQuestionAnswers, type ChatImage, type ChatItem, type EffortLevel, type PermissionChoice, type QueuedChoice } from '../shared/chat.ts';
import { EMPTY_DELIVERY, type SessionDelivery } from '../shared/delivery.ts';
import type { DiffSummary, FileChange, FileDiff, ShowInFinderResult } from '../shared/diff.ts';
import { isStoredDrawerHeight } from '../shared/drawerHeight.ts';
import { isChainId, type GateSnapshot } from '../shared/gate.ts';
import type { KeelInstallResult, KeelSetupView } from '../shared/keelSetup.ts';
import type { ProgressAddResult, ProgressList } from '../shared/progress.ts';
import { isPaneSide, isStoredPaneWidth, type PaneSide } from '../shared/paneWidths.ts';
import { isPreferencesPatch, type PreferencesPatch } from '../shared/preferences.ts';
import type { UpdateView } from '../shared/update.ts';
import {
  INVOKE_CHANNELS,
  SEND_CHANNELS,
  SESSION_CLOSED,
  isPtySessionKind,
  isWorktreeOpener,
  type AddProjectResult,
  type AppMetrics,
  type AppSnapshot,
  type ChooseClaudeResult,
  type ClearClaudeChoiceResult,
  type BaseBranchList,
  type CloseHold,
  type CloseSessionResult,
  type CreateSessionResult,
  type PastChatList,
  type PullRequestResult,
  type PushWorktreeResult,
  type PtySessionKind,
  type CreateWorktreeResult,
  type OpenApprovalResult,
  type OpenWorktreeResult,
  type WorktreeOpener,
  type RemoveWorktreeResult,
  type SetWorktreeArchivedResult,
  type WorktreeRemovalPlan,
  type WorktreeTitles,
} from '../shared/ipc.ts';
import {
  isProgressTextArg,
  isProjectId,
  isRefArg,
  isSessionId,
  isTerminalDimension,
  isDiffFileArg,
  isFileChange,
  isTerminalInput,
  isWorktreeId,
} from './ipcArgs.ts';
import { isCredentialHelperKey, type CredentialHelperKey } from './settingsEnv.ts';

export interface IpcSender {
  senderFrame?: { url: string } | null;
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcSender, ...args: unknown[]) => unknown): void;
  on(channel: string, listener: (event: IpcSender, ...args: unknown[]) => void): void;
}

export interface AppServices {
  snapshot(): AppSnapshot;
  metrics(): Promise<AppMetrics>;
  addProject(): Promise<AddProjectResult>;
  createSession(worktreeId: string, cols: number, rows: number, kind: PtySessionKind): Promise<CreateSessionResult>;
  closeSession(sessionId: string, confirmed: boolean): Promise<CloseSessionResult>;
  sessionHold(sessionId: string): Promise<CloseHold | null>;
  resumeSession(sessionId: string, cols: number, rows: number): Promise<CreateSessionResult>;
  openWorktree(worktreeId: string, opener: WorktreeOpener): Promise<OpenWorktreeResult>;
  removeProject(projectId: string): Promise<void>;
  listBases(projectId: string): Promise<BaseBranchList>;
  createWorktree(projectId: string, base: string, branch: string): Promise<CreateWorktreeResult>;
  removalPlan(worktreeId: string): Promise<WorktreeRemovalPlan>;
  removeWorktree(worktreeId: string, ignoredToken: string | null): Promise<RemoveWorktreeResult>;
  worktreeTitles(): Promise<WorktreeTitles>;
  confirmDataDirs(): void;
  chooseClaude(): Promise<ChooseClaudeResult>;
  clearClaudeChoice(): ClearClaudeChoiceResult;
  checkClaude(): Promise<boolean>;
  confirmPluginDirs(): Promise<boolean>;
  confirmCredentialHelper(key: CredentialHelperKey): Promise<boolean>;
  setPaneWidth(side: PaneSide, px: number | null): boolean;
  setDiffDrawerHeight(px: number | null): boolean;
  setSelection(worktreeId: string, sessionId: string | null): boolean;
  setProjectCollapsed(projectId: string, collapsed: boolean): boolean;
  setWorktreeArchived(worktreeId: string, archived: boolean): Promise<SetWorktreeArchivedResult>;
  setPreferences(patch: PreferencesPatch): boolean;
  checkKeel(): Promise<KeelSetupView>;
  installKeel(): Promise<KeelInstallResult>;
  updateKeel(): Promise<KeelInstallResult>;
  copyKeelCommands(): boolean;
  dismissKeelSetup(): void;
  updateView(): Promise<UpdateView>;
  updateCheck(): Promise<void>;
  updateInstall(): Promise<boolean>;
  dismissInstallFailure(): Promise<void>;
  quit(): void;
  reloadWindow(): void;
  gateSnapshot(): GateSnapshot;
  focusWorktree(worktreeId: string): void;
  openApproval(chainId: string): Promise<OpenApprovalResult>;
  pushWorktree(worktreeId: string): Promise<PushWorktreeResult>;
  openPullRequest(worktreeId: string): Promise<PullRequestResult>;
  diffSummary(worktreeId: string): Promise<DiffSummary>;
  diffFile(worktreeId: string, path: string, change: FileChange, full: boolean): Promise<FileDiff>;
  diffShowInFinder(worktreeId: string, path: string): Promise<ShowInFinderResult>;
  worktreeFiles(worktreeId: string): Promise<WorktreeFiles>;
  artifactsList(worktreeId: string, filter: string): Promise<ArtifactList>;
  artifactsRead(worktreeId: string, artifactId: string): Promise<ArtifactContent>;
  artifactsRender(worktreeId: string, artifactId: string, width: number): Promise<ArtifactPicture>;
  progressList(worktreeId: string): Promise<ProgressList>;
  progressAdd(worktreeId: string, text: string): Promise<ProgressAddResult>;
  createChat(worktreeId: string): Promise<CreateSessionResult>;
  createCodexChat(worktreeId: string): Promise<CreateSessionResult>;
  chatItems(sessionId: string): ChatItem[];
  chatDelivery(sessionId: string): SessionDelivery;
  chatSend(sessionId: string, text: string, images: ChatImage[]): boolean;
  chatStop(sessionId: string): Promise<void>;
  chatSetModel(sessionId: string, model: string | null): Promise<boolean>;
  chatSetEffort(sessionId: string, effort: EffortLevel | null): Promise<boolean>;
  chatPermission(sessionId: string, itemId: string, choice: PermissionChoice): boolean;
  chatQueued(sessionId: string, itemId: string, choice: QueuedChoice): boolean;
  pastChats(worktreeId: string): Promise<PastChatList>;
  openPastChat(worktreeId: string, sessionId: string): Promise<CreateSessionResult>;
  chatAnswer(sessionId: string, itemId: string, answers: string[]): boolean;
  writeInput(sessionId: string, data: string): void;
  resize(sessionId: string, cols: number, rows: number): void;
}

export const INVALID_REQUEST = 'Invalid request';

export function registerIpc(
  ipc: IpcMainLike,
  isAppFrame: (event: IpcSender) => boolean,
  services: AppServices,
  log: (event: string, fields: Record<string, unknown>) => void,
): void {
  const handle = (channel: string, handler: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, (event, ...args) => {
      if (!isAppFrame(event)) throw new Error(`refused ${channel} from ${event.senderFrame?.url ?? 'unknown frame'}`);
      return handler(...args);
    });
  };
  const listen = (channel: string, handler: (...args: unknown[]) => void) => {
    ipc.on(channel, (event, ...args) => {
      if (isAppFrame(event)) handler(...args);
      else log('ipc.refused', { channel });
    });
  };

  handle(INVOKE_CHANNELS.snapshot, () => services.snapshot());
  handle(INVOKE_CHANNELS.metrics, () => services.metrics());
  handle(INVOKE_CHANNELS.addProject, () => services.addProject());
  handle(INVOKE_CHANNELS.createSession, (worktreeId, cols, rows, kind = 'terminal') => {
    if (!isWorktreeId(worktreeId) || !isTerminalDimension(cols) || !isTerminalDimension(rows) || !isPtySessionKind(kind)) {
      return { ok: false, error: 'Invalid session request' } satisfies CreateSessionResult;
    }
    return services.createSession(worktreeId, cols, rows, kind);
  });
  handle(INVOKE_CHANNELS.closeSession, async (sessionId, confirmed) => {
    if (!isSessionId(sessionId) || typeof confirmed !== 'boolean') return SESSION_CLOSED;
    return services.closeSession(sessionId, confirmed);
  });
  handle(INVOKE_CHANNELS.sessionHold, async (sessionId) => (isSessionId(sessionId) ? services.sessionHold(sessionId) : null));
  handle(INVOKE_CHANNELS.resumeSession, (sessionId, cols, rows) => {
    if (!isSessionId(sessionId) || !isTerminalDimension(cols) || !isTerminalDimension(rows)) {
      return { ok: false, error: 'Invalid session request' } satisfies CreateSessionResult;
    }
    return services.resumeSession(sessionId, cols, rows);
  });
  handle(INVOKE_CHANNELS.openWorktree, (worktreeId, opener) => {
    if (!isWorktreeId(worktreeId) || !isWorktreeOpener(opener)) return { ok: false, error: INVALID_REQUEST } satisfies OpenWorktreeResult;
    return services.openWorktree(worktreeId, opener);
  });
  handle(INVOKE_CHANNELS.removeProject, async (projectId) => {
    if (isProjectId(projectId)) await services.removeProject(projectId);
  });
  handle(INVOKE_CHANNELS.listBases, (projectId) => {
    if (!isProjectId(projectId)) return { ok: false, error: INVALID_REQUEST } satisfies BaseBranchList;
    return services.listBases(projectId);
  });
  handle(INVOKE_CHANNELS.createWorktree, (projectId, base, branch) => {
    if (!isProjectId(projectId) || !isRefArg(base) || !isRefArg(branch)) {
      return { ok: false, error: INVALID_REQUEST } satisfies CreateWorktreeResult;
    }
    return services.createWorktree(projectId, base, branch);
  });
  handle(INVOKE_CHANNELS.removalPlan, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { ok: false, error: INVALID_REQUEST } satisfies WorktreeRemovalPlan;
    return services.removalPlan(worktreeId);
  });
  handle(INVOKE_CHANNELS.removeWorktree, (worktreeId, ignoredToken) => {
    if (!isWorktreeId(worktreeId) || !isIgnoredToken(ignoredToken)) return { ok: false, error: INVALID_REQUEST } satisfies RemoveWorktreeResult;
    return services.removeWorktree(worktreeId, ignoredToken);
  });
  handle(INVOKE_CHANNELS.worktreeTitles, () => services.worktreeTitles());
  handle(INVOKE_CHANNELS.confirmDataDirs, () => services.confirmDataDirs());
  handle(INVOKE_CHANNELS.chooseClaude, () => services.chooseClaude());
  handle(INVOKE_CHANNELS.clearClaudeChoice, () => services.clearClaudeChoice());
  handle(INVOKE_CHANNELS.checkClaude, () => services.checkClaude());
  handle(INVOKE_CHANNELS.confirmPluginDirs, () => services.confirmPluginDirs());
  handle(INVOKE_CHANNELS.confirmCredentialHelper, (key) => isCredentialHelperKey(key) && services.confirmCredentialHelper(key));
  handle(INVOKE_CHANNELS.setPaneWidth, (side, px) => isPaneSide(side) && isStoredPaneWidth(side, px) && services.setPaneWidth(side, px));
  handle(INVOKE_CHANNELS.setDiffDrawerHeight, (px) => isStoredDrawerHeight(px) && services.setDiffDrawerHeight(px));
  handle(INVOKE_CHANNELS.setPreferences, (patch) => isPreferencesPatch(patch) && services.setPreferences(patch));
  handle(INVOKE_CHANNELS.setSelection, (worktreeId, sessionId) => isWorktreeId(worktreeId) && (sessionId === null || isSessionId(sessionId)) && services.setSelection(worktreeId, sessionId));
  handle(INVOKE_CHANNELS.setProjectCollapsed, (projectId, collapsed) => isProjectId(projectId) && typeof collapsed === 'boolean' && services.setProjectCollapsed(projectId, collapsed));
  handle(INVOKE_CHANNELS.setWorktreeArchived, (worktreeId, archived) => {
    if (!isWorktreeId(worktreeId) || typeof archived !== 'boolean') return { ok: false, error: INVALID_REQUEST } satisfies SetWorktreeArchivedResult;
    return services.setWorktreeArchived(worktreeId, archived);
  });
  handle(INVOKE_CHANNELS.checkKeel, () => services.checkKeel());
  handle(INVOKE_CHANNELS.installKeel, () => services.installKeel());
  handle(INVOKE_CHANNELS.updateKeel, () => services.updateKeel());
  handle(INVOKE_CHANNELS.copyKeelCommands, () => services.copyKeelCommands());
  handle(INVOKE_CHANNELS.dismissKeelSetup, () => services.dismissKeelSetup());
  handle(INVOKE_CHANNELS.updateView, () => services.updateView());
  handle(INVOKE_CHANNELS.updateCheck, () => services.updateCheck());
  handle(INVOKE_CHANNELS.updateInstall, () => services.updateInstall());
  handle(INVOKE_CHANNELS.dismissInstallFailure, () => services.dismissInstallFailure());
  handle(INVOKE_CHANNELS.quit, () => services.quit());
  handle(INVOKE_CHANNELS.reloadWindow, (...args) => {
    if (args.length !== 0) return false;
    services.reloadWindow();
    return true;
  });
  handle(INVOKE_CHANNELS.gateSnapshot, () => services.gateSnapshot());
  handle(INVOKE_CHANNELS.focusWorktree, (worktreeId) => {
    if (isWorktreeId(worktreeId)) services.focusWorktree(worktreeId);
  });
  handle(INVOKE_CHANNELS.pushWorktree, (worktreeId) => (isWorktreeId(worktreeId) ? services.pushWorktree(worktreeId) : ({ ok: false, error: 'Invalid request' } satisfies PushWorktreeResult)));
  handle(INVOKE_CHANNELS.openPullRequest, (worktreeId) => (isWorktreeId(worktreeId) ? services.openPullRequest(worktreeId) : ({ ok: false, error: 'Invalid request' } satisfies PullRequestResult)));
  handle(INVOKE_CHANNELS.openApproval, (chainId) => {
    if (!isChainId(chainId)) {
      log('approval.invalid_chain_id', { received: typeof chainId === 'string' ? chainId.slice(0, 80) : typeof chainId });
      return { ok: false, error: INVALID_REQUEST } satisfies OpenApprovalResult;
    }
    return services.openApproval(chainId);
  });
  handle(INVOKE_CHANNELS.diffSummary, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { kind: 'failed', base: null, error: INVALID_REQUEST } satisfies DiffSummary;
    return services.diffSummary(worktreeId);
  });
  handle(INVOKE_CHANNELS.diffFile, (worktreeId, path, change, full) => {
    if (!isWorktreeId(worktreeId) || !isDiffFileArg(path) || !isFileChange(change) || typeof full !== 'boolean') {
      return { kind: 'failed', path: typeof path === 'string' ? path.slice(0, 200) : '', error: INVALID_REQUEST } satisfies FileDiff;
    }
    return services.diffFile(worktreeId, path, change, full);
  });
  handle(INVOKE_CHANNELS.diffShowInFinder, (worktreeId, path) => {
    if (!isWorktreeId(worktreeId) || !isDiffFileArg(path)) return { ok: false, error: INVALID_REQUEST } satisfies ShowInFinderResult;
    return services.diffShowInFinder(worktreeId, path);
  });
  handle(INVOKE_CHANNELS.worktreeFiles, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { kind: 'failed', error: INVALID_REQUEST } satisfies WorktreeFiles;
    return services.worktreeFiles(worktreeId);
  });
  handle(INVOKE_CHANNELS.artifactsList, (worktreeId, filter) => {
    if (!isWorktreeId(worktreeId) || !isArtifactFilter(filter)) return { kind: 'failed', error: INVALID_REQUEST } satisfies ArtifactList;
    return services.artifactsList(worktreeId, filter);
  });
  handle(INVOKE_CHANNELS.artifactsRead, (worktreeId, artifactId) => {
    if (!isWorktreeId(worktreeId) || !isArtifactId(artifactId)) return { kind: 'failed', error: INVALID_REQUEST } satisfies ArtifactContent;
    return services.artifactsRead(worktreeId, artifactId);
  });
  handle(INVOKE_CHANNELS.artifactsRender, (worktreeId, artifactId, width) => {
    if (!isWorktreeId(worktreeId) || !isArtifactId(artifactId) || !isRenderWidthHint(width)) return { kind: 'failed', error: INVALID_REQUEST } satisfies ArtifactPicture;
    return services.artifactsRender(worktreeId, artifactId, width);
  });
  handle(INVOKE_CHANNELS.progressList, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { kind: 'failed', error: INVALID_REQUEST } satisfies ProgressList;
    return services.progressList(worktreeId);
  });
  handle(INVOKE_CHANNELS.progressAdd, (worktreeId, text) => {
    if (!isWorktreeId(worktreeId) || !isProgressTextArg(text)) return { ok: false, error: INVALID_REQUEST } satisfies ProgressAddResult;
    return services.progressAdd(worktreeId, text);
  });

  handle(INVOKE_CHANNELS.createChat, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { ok: false, error: INVALID_REQUEST } satisfies CreateSessionResult;
    return services.createChat(worktreeId);
  });
  handle(INVOKE_CHANNELS.createCodexChat, (worktreeId) => {
    if (!isWorktreeId(worktreeId)) return { ok: false, error: INVALID_REQUEST } satisfies CreateSessionResult;
    return services.createCodexChat(worktreeId);
  });
  handle(INVOKE_CHANNELS.chatItems, (sessionId) => (isSessionId(sessionId) ? services.chatItems(sessionId) : []));
  handle(INVOKE_CHANNELS.chatDelivery, (sessionId) => (isSessionId(sessionId) ? services.chatDelivery(sessionId) : EMPTY_DELIVERY));
  handle(INVOKE_CHANNELS.chatSend, (sessionId, text, images = []) => isSessionId(sessionId) && isChatSend(text, images) && services.chatSend(sessionId, text as string, images as ChatImage[]));
  handle(INVOKE_CHANNELS.chatStop, async (sessionId) => {
    if (isSessionId(sessionId)) await services.chatStop(sessionId);
  });
  handle(INVOKE_CHANNELS.chatSetModel, (sessionId, model) => isSessionId(sessionId) && (model === null || isModelValue(model)) && services.chatSetModel(sessionId, model));
  handle(INVOKE_CHANNELS.chatSetEffort, (sessionId, effort) => isSessionId(sessionId) && (effort === null || isEffortLevel(effort)) && services.chatSetEffort(sessionId, effort));
  handle(
    INVOKE_CHANNELS.chatPermission,
    (sessionId, itemId, choice) => isSessionId(sessionId) && isChatRequestId(itemId) && isPermissionChoice(choice) && services.chatPermission(sessionId, itemId, choice),
  );
  handle(INVOKE_CHANNELS.pastChats, (worktreeId) => (isWorktreeId(worktreeId) ? services.pastChats(worktreeId) : ({ kind: 'failed', error: 'Invalid request' } satisfies PastChatList)));
  handle(INVOKE_CHANNELS.openPastChat, (worktreeId, sessionId) =>
    isWorktreeId(worktreeId) && isSessionId(sessionId) ? services.openPastChat(worktreeId, sessionId) : ({ ok: false, error: 'Invalid request' } satisfies CreateSessionResult),
  );
  handle(INVOKE_CHANNELS.chatQueued, (sessionId, itemId, choice) => isSessionId(sessionId) && isChatRequestId(itemId) && isQueuedChoice(choice) && services.chatQueued(sessionId, itemId, choice));
  handle(
    INVOKE_CHANNELS.chatAnswer,
    (sessionId, itemId, answers) => isSessionId(sessionId) && isChatRequestId(itemId) && isQuestionAnswers(answers) && services.chatAnswer(sessionId, itemId, answers),
  );

  listen(SEND_CHANNELS.sessionInput, (sessionId, data) => {
    if (isSessionId(sessionId) && isTerminalInput(data)) services.writeInput(sessionId, data);
  });
  listen(SEND_CHANNELS.sessionResize, (sessionId, cols, rows) => {
    if (isSessionId(sessionId) && isTerminalDimension(cols) && isTerminalDimension(rows)) services.resize(sessionId, cols, rows);
  });
}
