import type { AgentAdapters, AgentDeps } from './agentAdapter.ts';
import { chatAdapter } from './chatAgent.ts';
import { codexAdapter } from './codexAgent.ts';
import { shellAdapter } from './shellAgent.ts';
import { terminalAdapter } from './terminalAgent.ts';

export function agentAdapters(deps: AgentDeps): AgentAdapters {
  return { terminal: terminalAdapter(deps), chat: chatAdapter(deps), shell: shellAdapter(deps), codex: codexAdapter(deps) };
}
