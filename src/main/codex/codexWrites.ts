import type { GateDetection } from '../gateCheck.ts';
import { keelLessDecision, type GatedRegistry } from '../gatedRegistry.ts';
import type { KeelAbsence } from '../keelSetup.ts';

export const STARTED_BY_CHAT_TEXT = 'A claude chat started this tab, so its requests can only be denied.';
export const GATED_REPO_TEXT = 'This repository is registered with keel, and no keel check runs on what Codex does, so its requests can only be denied.';

export function gateUnreadText(detail: string): string {
  return `binnacle could not read whether keel gates this repository (${detail}), so its requests can only be denied.`;
}

export interface CodexWritesDeps {
  keelAbsence: (cwd: string) => Promise<KeelAbsence | null>;
  readRegistry: () => GatedRegistry;
  originKey: (cwd: string) => Promise<string | null>;
  detectGate: (cwd: string) => Promise<GateDetection>;
}

export async function codexWritesRefusal(deps: CodexWritesDeps, cwd: string): Promise<string | null> {
  if ((await deps.keelAbsence(cwd)) === null) {
    const gate = await deps.detectGate(cwd);
    if (gate.kind === 'unknown') return gateUnreadText(gate.detail);
    return gate.kind === 'gated' ? GATED_REPO_TEXT : null;
  }
  const registry = deps.readRegistry();
  const decision = keelLessDecision(registry, registry.kind === 'rows' ? await deps.originKey(cwd) : null);
  if (decision.run) return null;
  return decision.reason === 'listed' ? GATED_REPO_TEXT : gateUnreadText(decision.detail);
}
