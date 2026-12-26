import type { Readable, Writable } from 'node:stream';
import { isPlainObject } from '../settingsEnv.ts';

export type RequestId = string | number;
export type Params = Record<string, unknown>;

export interface AppServerHandlers {
  notified(method: string, params: Params): void;
  asked(id: RequestId, method: string, params: Params): void;
}

export class AppServerError extends Error {}

const METHOD_NOT_FOUND = -32601;

interface Waiter {
  resolve(result: Params): void;
  reject(error: AppServerError): void;
}

export class AppServerClient {
  readonly #input: Writable | null;
  readonly #waiting = new Map<RequestId, Waiter>();
  readonly #handlers: AppServerHandlers;
  #lastId = 0;

  constructor({ stdin, stdout }: { stdin: Writable | null; stdout: Readable | null }, handlers: AppServerHandlers) {
    this.#input = stdin;
    this.#handlers = handlers;
    stdin?.on('error', () => undefined);
    if (stdout) readLines(stdout, (line) => this.#read(line));
  }

  request(method: string, params: Params): Promise<Params> {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.#write({ id, method, params });
    });
  }

  notify(method: string): void {
    this.#write({ method });
  }

  answer(id: RequestId, result: Params): void {
    this.#write({ id, result });
  }

  refuse(id: RequestId, method: string): void {
    this.#write({ id, error: { code: METHOD_NOT_FOUND, message: `binnacle does not answer ${method}` } });
  }

  end(): void {
    this.#input?.end();
  }

  #write(message: Params): void {
    if (this.#input?.writable) this.#input.write(`${JSON.stringify(message)}\n`);
  }

  #read(line: string): void {
    const message = parseMessage(line);
    if (message === null) return;
    const { id, method } = message;
    const params = isPlainObject(message.params) ? message.params : {};
    const hasId = typeof id === 'string' || typeof id === 'number';
    if (typeof method === 'string') {
      if (hasId) this.#handlers.asked(id, method, params);
      else this.#handlers.notified(method, params);
      return;
    }
    if (!hasId) return;
    const waiter = this.#waiting.get(id);
    this.#waiting.delete(id);
    if (isPlainObject(message.result)) waiter?.resolve(message.result);
    else waiter?.reject(new AppServerError(errorText(message.error)));
  }
}

function parseMessage(line: string): Params | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  return isPlainObject(error) && typeof error.message === 'string' ? error.message : 'Codex gave an answer binnacle cannot read.';
}

function readLines(output: Readable, onLine: (line: string) => void): void {
  let unfinished = '';
  output.setEncoding('utf8');
  output.on('data', (text: string) => {
    const [first = '', ...rest] = text.split('\n');
    const lines = [unfinished + first, ...rest];
    unfinished = lines.pop() ?? '';
    for (const line of lines) onLine(line);
  });
  output.on('end', () => {
    if (unfinished !== '') onLine(unfinished);
  });
}
