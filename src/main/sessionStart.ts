import type { CreateSessionResult, SessionKind, SettingsFinding, StartRefusal } from '../shared/ipc.ts';
import type { GateDetection } from './gateCheck.ts';
import type { CreateSessionRequest, SessionManager } from './sessionManager.ts';

const GATED_DETAIL = "this repo is in keel's registry";
export const CHAT_HOOKS_UNPROVEN =
  'keel hooks have not been shown to fire in SDK chat sessions, so chat is refused on gated repos; use an Agent terminal';

export interface SessionStartDeps {
  isPackaged: boolean;
  detectGate: (cwd: string) => Promise<GateDetection>;
  settingsFiles: (cwd: string) => string[];
  scanSettings: (files: readonly string[]) => SettingsFinding | null;
  sessions: Pick<SessionManager, 'create' | 'createChat' | 'createRefused'>;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type SessionStartRequest = Omit<CreateSessionRequest, 'settingsFiles'> & { kind: SessionKind };

export async function startSession(deps: SessionStartDeps, request: SessionStartRequest): Promise<CreateSessionResult> {
  const { worktreeId, cwd, kind } = request;
  const gate = await deps.detectGate(cwd);
  deps.log('session.gate', { worktreeId, cwd, kind, packaged: deps.isPackaged, gate });
  const gateRefusal = refusalFor(gate, kind, deps.isPackaged);
  if (gateRefusal) return deps.sessions.createRefused(worktreeId, kind, gateRefusal);

  const settingsFiles = deps.settingsFiles(cwd);
  const finding = deps.scanSettings(settingsFiles);
  if (finding) return deps.sessions.createRefused(worktreeId, kind, { kind: 'settings', finding });
  if (kind === 'chat') return deps.sessions.createChat({ worktreeId, cwd, claudePath: request.claudePath, env: request.env, settingsFiles });
  return deps.sessions.create({ ...request, settingsFiles });
}

function refusalFor(gate: GateDetection, kind: SessionKind, isPackaged: boolean): StartRefusal | null {
  if (gate.kind === 'ungated') return null;
  const detail = gate.kind === 'unknown' ? gate.detail : GATED_DETAIL;
  if (!isPackaged) return { kind: 'dev_build', gate: gate.kind, detail };
  if (kind === 'chat') return { kind: 'chat_gated', gate: gate.kind, detail: CHAT_HOOKS_UNPROVEN };
  return null;
}
