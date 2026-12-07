import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export type Logger = (event: string, fields?: Record<string, unknown>) => void;

export function createFileLogger(file: string, now: () => Date = () => new Date()): Logger {
  mkdirSync(path.dirname(file), { recursive: true });
  return (event, fields = {}) => {
    appendFileSync(file, `${now().toISOString()} ${event} ${JSON.stringify(fields)}\n`);
  };
}
