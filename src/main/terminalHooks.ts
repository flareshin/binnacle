import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { canonicalJson } from './canonicalJson.ts';
import type { Logger } from './log.ts';
import { isPlainObject } from './settingsEnv.ts';

export const HOOK_HOST = '127.0.0.1';
export const HOOK_TIMEOUT_SECONDS = 2;
export const MAX_HOOK_BODY_BYTES = 16 * 1024 * 1024;
const TOKEN_BYTES = 24;

export type TerminalEvent =
  | { kind: 'turn_started' }
  | { kind: 'asks'; call: string }
  | { kind: 'tool_done'; call: string; mainThread: boolean }
  | { kind: 'turn_ended' };

const HOOKED_EVENTS: Readonly<Record<string, string | null>> = {
  UserPromptSubmit: null,
  PreToolUse: 'AskUserQuestion|ExitPlanMode',
  PermissionRequest: null,
  PostToolUse: null,
  PostToolUseFailure: null,
  Notification: 'idle_prompt|elicitation_dialog|elicitation_url_dialog',
  Stop: null,
  StopFailure: null,
};

export function hookSettings(url: string): string {
  const handler = { type: 'http', url, timeout: HOOK_TIMEOUT_SECONDS };
  const hooks = Object.fromEntries(Object.entries(HOOKED_EVENTS).map(([event, matcher]) => [event, [{ ...(matcher !== null && { matcher }), hooks: [handler] }]]));
  return JSON.stringify({ hooks });
}

export function terminalEventFrom(body: string): TerminalEvent | null {
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isPlainObject(input)) return null;
  const mainThread = input.agent_id === undefined;
  switch (input.hook_event_name) {
    case 'UserPromptSubmit':
      return { kind: 'turn_started' };
    case 'PreToolUse':
    case 'PermissionRequest':
      return { kind: 'asks', call: callOf(input) };
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return { kind: 'tool_done', call: callOf(input), mainThread };
    case 'Notification':
      return input.notification_type === 'idle_prompt' ? { kind: 'turn_ended' } : { kind: 'asks', call: 'elicitation' };
    case 'Stop':
    case 'StopFailure':
      return mainThread ? { kind: 'turn_ended' } : null;
    default:
      return null;
  }
}

function callOf(input: Record<string, unknown>): string {
  return canonicalJson({ tool: input.tool_name ?? null, input: input.tool_input ?? null });
}

export interface TerminalHook {
  settings: string;
  stop(): void;
}

export class TerminalHooks {
  readonly #server: Server;
  readonly #port: number;
  readonly #listeners: Map<string, (event: TerminalEvent) => void>;

  private constructor(server: Server, port: number, listeners: Map<string, (event: TerminalEvent) => void>) {
    this.#server = server;
    this.#port = port;
    this.#listeners = listeners;
  }

  static async start(log: Logger): Promise<TerminalHooks | null> {
    const listeners = new Map<string, (event: TerminalEvent) => void>();
    const server = createServer((request, response) => {
      const listener = request.method === 'POST' ? listeners.get((request.url ?? '').slice(1)) : undefined;
      if (listener === undefined) {
        request.resume();
        response.writeHead(404).end();
        return;
      }
      void readBody(request).then((body) => {
        const event = body === null ? null : terminalEventFrom(body);
        if (event !== null) listener(event);
        response.writeHead(200).end();
      }, () => response.destroy());
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, HOOK_HOST, resolve);
      });
    } catch (error) {
      log('terminal_hooks.off', { message: error instanceof Error ? error.message : String(error) });
      return null;
    }
    server.unref();
    return new TerminalHooks(server, (server.address() as AddressInfo).port, listeners);
  }

  listen(listener: (event: TerminalEvent) => void): TerminalHook {
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    this.#listeners.set(token, listener);
    return { settings: hookSettings(`http://${HOOK_HOST}:${this.#port}/${token}`), stop: () => void this.#listeners.delete(token) };
  }

  close(): void {
    this.#listeners.clear();
    this.#server.close();
    this.#server.closeAllConnections();
  }
}

async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes <= MAX_HOOK_BODY_BYTES) chunks.push(chunk);
  }
  return bytes > MAX_HOOK_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8');
}
