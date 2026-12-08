import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import { MarkdownService, type Drawing, type MarkdownPlace, type WorkerEvents, type WorkerHandle } from './markdownService.ts';

export const MarkdownServiceContext = createContext(
  new MarkdownService({
    startWorker: startMarkdownWorker,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    now: () => performance.now(),
    report: (event, detail) => console.warn(event, JSON.stringify(detail)),
  }),
);

export function useMarkdownDrawing(source: string, place: MarkdownPlace, read?: object): Drawing {
  const service = useContext(MarkdownServiceContext);
  const watch = useCallback((onChange: () => void) => service.watch(source, place, onChange), [service, source, place]);
  const snapshot = () => service.drawing(source);
  useEffect(() => {
    if (read !== undefined) service.retryNotDrawn(source, place);
  }, [service, source, place, read]);
  return useSyncExternalStore(watch, snapshot, snapshot);
}

export function startMarkdownWorker(events: WorkerEvents): WorkerHandle {
  const worker = new Worker(new URL('./markdown.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event) => events.message(event.data);
  worker.onerror = () => events.failed('error');
  worker.onmessageerror = () => events.failed('messageerror');
  return { post: (request) => worker.postMessage(request), terminate: () => worker.terminate() };
}
