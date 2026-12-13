import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ChatItem } from '../shared/chat.ts';
import type { SessionDelivery } from '../shared/delivery.ts';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type BinnacleApi, type SessionState } from '../shared/ipc.ts';
import type { MenuCommand } from '../shared/menu.ts';
import type { Notice, NoticeTarget } from '../shared/notice.ts';
import type { UpdateView } from '../shared/update.ts';

function subscribe<Args extends unknown[]>(channel: string, listener: (...args: Args) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as Args));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: BinnacleApi = {
  snapshot: () => ipcRenderer.invoke(INVOKE_CHANNELS.snapshot),
  metrics: () => ipcRenderer.invoke(INVOKE_CHANNELS.metrics),
  addProject: () => ipcRenderer.invoke(INVOKE_CHANNELS.addProject),
  createSession: (worktreeId, cols, rows, kind = 'terminal') => ipcRenderer.invoke(INVOKE_CHANNELS.createSession, worktreeId, cols, rows, kind),
  closeSession: (sessionId, confirmed) => ipcRenderer.invoke(INVOKE_CHANNELS.closeSession, sessionId, confirmed),
  sessionHold: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.sessionHold, sessionId),
  resumeSession: (sessionId, cols, rows) => ipcRenderer.invoke(INVOKE_CHANNELS.resumeSession, sessionId, cols, rows),
  removeProject: (projectId) => ipcRenderer.invoke(INVOKE_CHANNELS.removeProject, projectId),
  listBases: (projectId) => ipcRenderer.invoke(INVOKE_CHANNELS.listBases, projectId),
  createWorktree: (projectId, base, branch) => ipcRenderer.invoke(INVOKE_CHANNELS.createWorktree, projectId, base, branch),
  removalPlan: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.removalPlan, worktreeId),
  removeWorktree: (worktreeId, ignoredToken) => ipcRenderer.invoke(INVOKE_CHANNELS.removeWorktree, worktreeId, ignoredToken),
  worktreeTitles: () => ipcRenderer.invoke(INVOKE_CHANNELS.worktreeTitles),
  openWorktree: (worktreeId, opener) => ipcRenderer.invoke(INVOKE_CHANNELS.openWorktree, worktreeId, opener),
  confirmDataDirs: () => ipcRenderer.invoke(INVOKE_CHANNELS.confirmDataDirs),
  chooseClaude: () => ipcRenderer.invoke(INVOKE_CHANNELS.chooseClaude),
  clearClaudeChoice: () => ipcRenderer.invoke(INVOKE_CHANNELS.clearClaudeChoice),
  confirmPluginDirs: () => ipcRenderer.invoke(INVOKE_CHANNELS.confirmPluginDirs),
  confirmCredentialHelper: (key) => ipcRenderer.invoke(INVOKE_CHANNELS.confirmCredentialHelper, key),
  setPaneWidth: (side, px) => ipcRenderer.invoke(INVOKE_CHANNELS.setPaneWidth, side, px),
  setDiffDrawerHeight: (px) => ipcRenderer.invoke(INVOKE_CHANNELS.setDiffDrawerHeight, px),
  setPreferences: (patch) => ipcRenderer.invoke(INVOKE_CHANNELS.setPreferences, patch),
  setSelection: (worktreeId, sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.setSelection, worktreeId, sessionId),
  setProjectCollapsed: (projectId, collapsed) => ipcRenderer.invoke(INVOKE_CHANNELS.setProjectCollapsed, projectId, collapsed),
  setWorktreeArchived: (worktreeId, archived) => ipcRenderer.invoke(INVOKE_CHANNELS.setWorktreeArchived, worktreeId, archived),
  checkKeel: () => ipcRenderer.invoke(INVOKE_CHANNELS.checkKeel),
  installKeel: () => ipcRenderer.invoke(INVOKE_CHANNELS.installKeel),
  updateKeel: () => ipcRenderer.invoke(INVOKE_CHANNELS.updateKeel),
  copyKeelCommands: () => ipcRenderer.invoke(INVOKE_CHANNELS.copyKeelCommands),
  dismissKeelSetup: () => ipcRenderer.invoke(INVOKE_CHANNELS.dismissKeelSetup),
  quit: () => void ipcRenderer.invoke(INVOKE_CHANNELS.quit),
  reloadWindow: () => void ipcRenderer.invoke(INVOKE_CHANNELS.reloadWindow),
  gateSnapshot: () => ipcRenderer.invoke(INVOKE_CHANNELS.gateSnapshot),
  focusWorktree: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.focusWorktree, worktreeId),
  openApproval: (chainId) => ipcRenderer.invoke(INVOKE_CHANNELS.openApproval, chainId),
  pushWorktree: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.pushWorktree, worktreeId),
  openPullRequest: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.openPullRequest, worktreeId),
  diffSummary: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.diffSummary, worktreeId),
  diffFile: (worktreeId, path, change, full) => ipcRenderer.invoke(INVOKE_CHANNELS.diffFile, worktreeId, path, change, full),
  diffShowInFinder: (worktreeId, path) => ipcRenderer.invoke(INVOKE_CHANNELS.diffShowInFinder, worktreeId, path),
  worktreeFiles: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.worktreeFiles, worktreeId),
  artifactsList: (worktreeId, filter) => ipcRenderer.invoke(INVOKE_CHANNELS.artifactsList, worktreeId, filter),
  artifactsRead: (worktreeId, artifactId) => ipcRenderer.invoke(INVOKE_CHANNELS.artifactsRead, worktreeId, artifactId),
  artifactsRender: (worktreeId, artifactId, width) => ipcRenderer.invoke(INVOKE_CHANNELS.artifactsRender, worktreeId, artifactId, width),
  progressList: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.progressList, worktreeId),
  progressAdd: (worktreeId, text) => ipcRenderer.invoke(INVOKE_CHANNELS.progressAdd, worktreeId, text),
  createChat: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.createChat, worktreeId),
  createCodexChat: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.createCodexChat, worktreeId),
  chatItems: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.chatItems, sessionId),
  chatDelivery: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.chatDelivery, sessionId),
  chatSend: (sessionId, text, images) => ipcRenderer.invoke(INVOKE_CHANNELS.chatSend, sessionId, text, images),
  chatStop: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.chatStop, sessionId),
  chatSetModel: (sessionId, model) => ipcRenderer.invoke(INVOKE_CHANNELS.chatSetModel, sessionId, model),
  chatSetEffort: (sessionId, effort) => ipcRenderer.invoke(INVOKE_CHANNELS.chatSetEffort, sessionId, effort),
  chatPermission: (sessionId, itemId, choice) => ipcRenderer.invoke(INVOKE_CHANNELS.chatPermission, sessionId, itemId, choice),
  chatQueued: (sessionId, itemId, choice) => ipcRenderer.invoke(INVOKE_CHANNELS.chatQueued, sessionId, itemId, choice),
  pastChats: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.pastChats, worktreeId),
  openPastChat: (worktreeId, sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.openPastChat, worktreeId, sessionId),
  chatAnswer: (sessionId, itemId, answers) => ipcRenderer.invoke(INVOKE_CHANNELS.chatAnswer, sessionId, itemId, answers),
  updateView: () => ipcRenderer.invoke(INVOKE_CHANNELS.updateView),
  updateCheck: () => ipcRenderer.invoke(INVOKE_CHANNELS.updateCheck),
  updateInstall: () => ipcRenderer.invoke(INVOKE_CHANNELS.updateInstall),
  dismissInstallFailure: () => ipcRenderer.invoke(INVOKE_CHANNELS.dismissInstallFailure),
  onUpdateChanged: (listener) => subscribe<[UpdateView]>(EVENT_CHANNELS.updateChanged, listener),
  onChatItem: (listener) => subscribe<[string, ChatItem]>(EVENT_CHANNELS.chatItem, listener),
  onChatDelivery: (listener) => subscribe<[string, SessionDelivery]>(EVENT_CHANNELS.chatDeliveryChanged, listener),
  sendInput: (sessionId, data) => ipcRenderer.send(SEND_CHANNELS.sessionInput, sessionId, data),
  resize: (sessionId, cols, rows) => ipcRenderer.send(SEND_CHANNELS.sessionResize, sessionId, cols, rows),
  onSessionData: (listener) => subscribe<[string, string]>(EVENT_CHANNELS.sessionData, listener),
  onSessionState: (listener) => subscribe<[string, SessionState]>(EVENT_CHANNELS.sessionState, listener),
  onAppChanged: (listener) => subscribe<[]>(EVENT_CHANNELS.appChanged, listener),
  onGateChanged: (listener) => subscribe<[]>(EVENT_CHANNELS.gateChanged, listener),
  onProgressChanged: (listener) => subscribe<[string]>(EVENT_CHANNELS.progressChanged, listener),
  onMenuCommand: (listener) => subscribe<[MenuCommand]>(EVENT_CHANNELS.menuCommand, listener),
  onNoticeBanner: (listener) => subscribe<[Notice]>(EVENT_CHANNELS.noticeBanner, listener),
  onNoticeFocus: (listener) => subscribe<[NoticeTarget]>(EVENT_CHANNELS.noticeFocus, listener),
};

contextBridge.exposeInMainWorld('binnacle', api);
