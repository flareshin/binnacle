import type { CreateSessionResult, SessionKind, SettingsFinding, StartRefusal } from '../shared/ipc.ts';
import type { GateDetection } from './gateCheck.ts';
import { keelLessDecision, type GatedRegistry } from './gatedRegistry.ts';
import type { KeelAbsence } from './keelSetup.ts';
import type { CreateSessionRequest, SessionManager } from './sessionManager.ts';
import { projectSettingsFiles } from './settingsEnv.ts';

const GATED_DETAIL = "this repo is in keel's registry";
export const CHAT_HOOKS_UNPROVEN =
  'keel hooks have not been shown to fire in SDK chat sessions, so chat is refused on gated repos; use an Agent terminal';

export interface SessionStartDeps {
  isPackaged: boolean;
  keelAbsence: (cwd: string) => Promise<KeelAbsence | null>;
  readRegistry: () => GatedRegistry;
  originKey: (cwd: string) => Promise<string | null>;
  detectGate: (cwd: string) => Promise<GateDetection>;
  settingsFiles: (cwd: string) => string[];
  keelUserSettingsFile: () => string;
  scanSettings: (files: readonly string[]) => SettingsFinding | null;
  sessions: Pick<SessionManager, 'create' | 'createChat' | 'createRefused' | 'resume' | 'resumeChat'>;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type SessionStartRequest = Omit<CreateSessionRequest, 'settingsFiles' | 'keelPluginFiles' | 'keelUserSettingsFile'> & { kind: SessionKind; resumeSessionId?: string };

export async function startSession(deps: SessionStartDeps, request: SessionStartRequest): Promise<CreateSessionResult> {
  const { worktreeId, cwd, kind } = request;
  const absence = await deps.keelAbsence(cwd);
  const refusal = absence ? await keelLessRefusal(deps, request, absence) : await gateRefusal(deps, request);
  if (refusal) return deps.sessions.createRefused(worktreeId, kind, refusal);

  const settingsFiles = deps.settingsFiles(cwd);
  const finding = deps.scanSettings(settingsFiles);
  if (finding) return deps.sessions.createRefused(worktreeId, kind, { kind: 'settings', finding });
  const keelWatch = absence ? { keelPluginFiles: [], keelUserSettingsFile: null } : { keelPluginFiles: projectSettingsFiles(cwd), keelUserSettingsFile: deps.keelUserSettingsFile() };
  const resumeSessionId = request.resumeSessionId;
  if (kind === 'chat') {
    const chat = { worktreeId, cwd, claudePath: request.claudePath, env: request.env, settingsFiles, ...keelWatch };
    return resumeSessionId === undefined ? deps.sessions.createChat(chat) : deps.sessions.resumeChat({ ...chat, sessionId: resumeSessionId });
  }
  const terminal = { ...request, settingsFiles, ...keelWatch };
  return resumeSessionId === undefined ? deps.sessions.create(terminal) : deps.sessions.resume({ ...terminal, sessionId: resumeSessionId });
}

async function keelLessRefusal(deps: SessionStartDeps, { worktreeId, cwd, kind }: SessionStartRequest, absence: KeelAbsence): Promise<StartRefusal | null> {
  const registry = deps.readRegistry();
  const originKey = registry.kind === 'rows' ? await deps.originKey(cwd) : null;
  const decision = keelLessDecision(registry, originKey);
  deps.log('session.keel_missing', { worktreeId, cwd, kind, packaged: deps.isPackaged, absence, registry: registry.kind, originKey, decision });
  if (decision.run) return null;
  return { kind: 'keel_missing', cause: absence.cause, causeDetail: absence.detail, reason: decision.reason, detail: decision.detail };
}

async function gateRefusal(deps: SessionStartDeps, { worktreeId, cwd, kind }: SessionStartRequest): Promise<StartRefusal | null> {
  const gate = await deps.detectGate(cwd);
  deps.log('session.gate', { worktreeId, cwd, kind, packaged: deps.isPackaged, gate });
  return refusalFor(gate, kind, deps.isPackaged);
}

function refusalFor(gate: GateDetection, kind: SessionKind, isPackaged: boolean): StartRefusal | null {
  if (gate.kind === 'ungated') return null;
  const detail = gate.kind === 'unknown' ? gate.detail : GATED_DETAIL;
  if (!isPackaged) return { kind: 'dev_build', gate: gate.kind, detail };
  if (kind === 'chat') return { kind: 'chat_gated', gate: gate.kind, detail: CHAT_HOOKS_UNPROVEN };
  return null;
}
