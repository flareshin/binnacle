export type OutputSink = (data: string) => void;

export class TerminalOutputRouter {
  readonly #sinks = new Map<string, OutputSink>();
  readonly #pending = new Map<string, string[]>();

  push(sessionId: string, data: string): void {
    const sink = this.#sinks.get(sessionId);
    if (sink) {
      sink(data);
      return;
    }
    const queued = this.#pending.get(sessionId) ?? [];
    queued.push(data);
    this.#pending.set(sessionId, queued);
  }

  attach(sessionId: string, sink: OutputSink): () => void {
    this.#sinks.set(sessionId, sink);
    for (const data of this.#pending.get(sessionId) ?? []) sink(data);
    this.#pending.delete(sessionId);
    return () => {
      if (this.#sinks.get(sessionId) === sink) this.#sinks.delete(sessionId);
    };
  }

  forget(sessionId: string): void {
    this.#sinks.delete(sessionId);
    this.#pending.delete(sessionId);
  }
}
