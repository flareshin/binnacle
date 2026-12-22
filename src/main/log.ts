import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export type Logger = (event: string, fields?: Record<string, unknown>) => void;

export function createFileLogger(file: string, now: () => Date = () => new Date()): Logger {
  return (event, fields = {}) => {
    appendOrDrop(file, `${now().toISOString()} ${event} ${JSON.stringify(fields)}\n`);
  };
}

function appendOrDrop(file: string, line: string): void {
  try {
    appendFileSync(file, line);
  } catch {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      appendFileSync(file, line);
    } catch {}
  }
}
