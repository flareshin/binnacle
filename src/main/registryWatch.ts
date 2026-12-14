import { readFileSync } from 'node:fs';
import { boundedRegistryRows, registryRowChanges, type RegistryRowChange, type RegistryRows } from '../shared/registryRows.ts';
import { BLANK_LINE, LINE_BREAK, ORIGIN_HEADER } from './gatedRegistry.ts';
import type { Logger } from './log.ts';

const MAX_CHANGES_LISTED = 100;

export interface RegistryWatchDeps {
  read: () => RegistryRows | null;
  lastSeen: RegistryRows | null;
  remember: (rows: RegistryRows) => void;
  now: () => Date;
  log: Logger;
}

export class RegistryWatch {
  readonly #deps: RegistryWatchDeps;
  #lastSeen: RegistryRows | null;
  #changes: RegistryRowChange[] = [];

  constructor(deps: RegistryWatchDeps) {
    this.#deps = deps;
    this.#lastSeen = deps.lastSeen;
  }

  see(): void {
    const current = this.#deps.read();
    if (current === null) return;
    const earlier = this.#lastSeen;
    const changes = earlier === null ? [] : registryRowChanges(earlier, current, this.#deps.now().toISOString());
    if (earlier !== null && changes.length === 0) return;
    this.#lastSeen = current;
    if (changes.length > 0) {
      this.#changes = [...this.#changes, ...changes].slice(-MAX_CHANGES_LISTED);
      this.#deps.log('registry.changed', { changes });
    }
    this.#remember(current);
  }

  #remember(rows: RegistryRows): void {
    try {
      this.#deps.remember(rows);
    } catch (error) {
      this.#deps.log('registry.not_remembered', { failure: String(error) });
    }
  }

  changesFor(origin: string): RegistryRowChange[] {
    return this.#changes.filter((change) => change.origin === origin);
  }
}

export function readRegistryRows(file: string): RegistryRows | null {
  try {
    return parseRegistryRows(readFileSync(file, 'utf8'));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null;
  }
}

export function parseRegistryRows(text: string): RegistryRows | null {
  const content = text.split(LINE_BREAK).filter((line) => !BLANK_LINE.test(line) && !line.startsWith('#'));
  if (content.length === 0) return {};
  const [header, ...lines] = content.map((line) => line.split('\t')) as [string[], ...string[][]];
  if (header[0] !== ORIGIN_HEADER) return null;
  if (lines.some(([origin = '']) => origin.trim() === '')) return null;
  return boundedRegistryRows(lines.map(([origin = '', ...values]) => [origin.toLowerCase(), values.map((value, index) => [header[index + 1] ?? `column ${index + 2}`, value] as const)]));
}
