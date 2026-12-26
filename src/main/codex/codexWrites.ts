import type { GateDetection } from '../gateCheck.ts';
import { keelLessDecision, type GatedRegistry } from '../gatedRegistry.ts';
import type { KeelAbsence } from '../keelSetup.ts';
import type { CodexGuard, GuardReading } from './codexGuard.ts';

export const STARTED_BY_CHAT_TEXT = 'A claude chat started this tab, so its requests can only be denied.';
export const DEV_BUILD_TEXT = 'This is a development build and keel gates this repository, so its requests can only be denied.';
export const NO_KEEL_TEXT = "Commands can only be denied here: keel is not installed or is switched off, so nothing checks them.";

export function gateUnreadText(detail: string): string {
  return `binnacle could not read whether keel gates this repository (${detail}), so its requests can only be denied.`;
}

export function gatedWithoutHookText(detail: string): string {
  return `keel gates this repository and its Codex hook is not ready (${detail}), so its requests can only be denied.`;
}

export function noHookText(detail: string): string {
  return `Commands can only be denied here: keel's Codex hook is not ready (${detail}).`;
}

export interface CodexWrites {
  editsRefused: string | null;
  commandsRefused: string | null;
  guard: CodexGuard | null;
}

export interface CodexWritesDeps {
  isPackaged: boolean;
  keelAbsence: (cwd: string) => Promise<KeelAbsence | null>;
  readRegistry: () => GatedRegistry;
  originKey: (cwd: string) => Promise<string | null>;
  detectGate: (cwd: string) => Promise<GateDetection>;
  readGuard: () => Promise<GuardReading>;
}

export function noWrites(reason: string): CodexWrites {
  return { editsRefused: reason, commandsRefused: reason, guard: null };
}

export async function codexWrites(deps: CodexWritesDeps, cwd: string): Promise<CodexWrites> {
  const absence = await deps.keelAbsence(cwd);
  if (absence !== null) return withoutKeel(deps, cwd);
  const gate = await deps.detectGate(cwd);
  if (gate.kind === 'unknown') return noWrites(gateUnreadText(gate.detail));
  if (gate.kind === 'gated' && !deps.isPackaged) return noWrites(DEV_BUILD_TEXT);
  const reading = await deps.readGuard();
  if (reading.ok) return { editsRefused: null, commandsRefused: null, guard: reading.guard };
  if (gate.kind === 'gated') return noWrites(gatedWithoutHookText(reading.detail));
  return { editsRefused: null, commandsRefused: noHookText(reading.detail), guard: null };
}

async function withoutKeel(deps: CodexWritesDeps, cwd: string): Promise<CodexWrites> {
  const registry = deps.readRegistry();
  const decision = keelLessDecision(registry, registry.kind === 'rows' ? await deps.originKey(cwd) : null);
  if (decision.run) return { editsRefused: null, commandsRefused: NO_KEEL_TEXT, guard: null };
  return noWrites(decision.reason === 'listed' ? gatedWithoutHookText('keel is not installed or is switched off') : gateUnreadText(decision.detail));
}
