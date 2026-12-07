import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type BinnacleApi, type SessionState } from '../shared/ipc.ts';

function subscribe<Args extends unknown[]>(channel: string, listener: (...args: Args) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as Args));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: BinnacleApi = {
  snapshot: () => ipcRenderer.invoke(INVOKE_CHANNELS.snapshot),
  metrics: () => ipcRenderer.invoke(INVOKE_CHANNELS.metrics),
  addProject: () => ipcRenderer.invoke(INVOKE_CHANNELS.addProject),
  createSession: (worktreeId, cols, rows) => ipcRenderer.invoke(INVOKE_CHANNELS.createSession, worktreeId, cols, rows),
  closeSession: (sessionId) => ipcRenderer.invoke(INVOKE_CHANNELS.closeSession, sessionId),
  removeProject: (projectId) => ipcRenderer.invoke(INVOKE_CHANNELS.removeProject, projectId),
  listBases: (projectId) => ipcRenderer.invoke(INVOKE_CHANNELS.listBases, projectId),
  createWorktree: (projectId, base, branch) => ipcRenderer.invoke(INVOKE_CHANNELS.createWorktree, projectId, base, branch),
  removalPlan: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.removalPlan, worktreeId),
  removeWorktree: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.removeWorktree, worktreeId),
  confirmDataDirs: () => ipcRenderer.invoke(INVOKE_CHANNELS.confirmDataDirs),
  confirmPluginDirs: (value) => ipcRenderer.invoke(INVOKE_CHANNELS.confirmPluginDirs, value),
  quit: () => void ipcRenderer.invoke(INVOKE_CHANNELS.quit),
  gateSnapshot: () => ipcRenderer.invoke(INVOKE_CHANNELS.gateSnapshot),
  focusWorktree: (worktreeId) => ipcRenderer.invoke(INVOKE_CHANNELS.focusWorktree, worktreeId),
  openApproval: (chainId) => ipcRenderer.invoke(INVOKE_CHANNELS.openApproval, chainId),
  sendInput: (sessionId, data) => ipcRenderer.send(SEND_CHANNELS.sessionInput, sessionId, data),
  resize: (sessionId, cols, rows) => ipcRenderer.send(SEND_CHANNELS.sessionResize, sessionId, cols, rows),
  onSessionData: (listener) => subscribe<[string, string]>(EVENT_CHANNELS.sessionData, listener),
  onSessionState: (listener) => subscribe<[string, SessionState]>(EVENT_CHANNELS.sessionState, listener),
  onAppChanged: (listener) => subscribe<[]>(EVENT_CHANNELS.appChanged, listener),
  onGateChanged: (listener) => subscribe<[]>(EVENT_CHANNELS.gateChanged, listener),
};

contextBridge.exposeInMainWorld('binnacle', api);
