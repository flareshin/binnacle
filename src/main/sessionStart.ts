import type { CreateSessionResult, SettingsFinding } from '../shared/ipc.ts';
import type { GateDetection } from './gateCheck.ts';
import type { CreateSessionRequest, SessionManager } from './sessionManager.ts';

const GATED_DETAIL = "this repo is in keel's registry";

export interface SessionStartDeps {
  isPackaged: boolean;
  detectGate: (cwd: string) => Promise<GateDetection>;
  settingsFiles: (cwd: string) => string[];
  scanSettings: (files: readonly string[]) => SettingsFinding | null;
  sessions: Pick<SessionManager, 'create' | 'createRefused'>;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type SessionStartRequest = Omit<CreateSessionRequest, 'settingsFiles'>;

export async function startSession(deps: SessionStartDeps, request: SessionStartRequest): Promise<CreateSessionResult> {
  const { worktreeId, cwd } = request;
  const gate = await deps.detectGate(cwd);
  deps.log('session.gate', { worktreeId, cwd, packaged: deps.isPackaged, gate });
  if (!deps.isPackaged && gate.kind !== 'ungated') {
    const detail = gate.kind === 'unknown' ? gate.detail : GATED_DETAIL;
    return deps.sessions.createRefused(worktreeId, { kind: 'dev_build', gate: gate.kind, detail });
  }

  const settingsFiles = deps.settingsFiles(cwd);
  const finding = deps.scanSettings(settingsFiles);
  if (finding) return deps.sessions.createRefused(worktreeId, { kind: 'settings', finding });
  return deps.sessions.create({ ...request, settingsFiles });
}
