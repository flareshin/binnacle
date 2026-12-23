import path from 'node:path';
import type { BinaryView } from '../shared/ipc.ts';

export type BinaryName = BinaryView['name'];

export function binaryCandidates(home: string, chosenClaude: string | null = null): Record<BinaryName, string[]> {
  const usualClaude = [
    path.join(home, '.local/bin/claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    path.join(home, '.claude/local/claude'),
  ];
  return {
    claude: chosenClaude === null ? usualClaude : [chosenClaude, ...usualClaude.filter((usual) => usual !== chosenClaude)],
    keel: [path.join(home, '.claude/bin/keel'), '/opt/homebrew/bin/keel', '/usr/local/bin/keel'],
    node: ['/opt/homebrew/bin/node', '/usr/local/bin/node'],
  };
}

export type ExecutableCheck = (file: string) => Promise<boolean>;

export async function resolveBinaries(home: string, isExecutable: ExecutableCheck, chosenClaude: string | null = null): Promise<BinaryView[]> {
  const candidates = binaryCandidates(home, chosenClaude);
  const names = Object.keys(candidates) as BinaryName[];
  return Promise.all(names.map((name) => resolveBinary(name, candidates[name], isExecutable)));
}

export function resolveClaude(home: string, isExecutable: ExecutableCheck, chosenClaude: string | null): Promise<BinaryView> {
  return resolveBinary('claude', binaryCandidates(home, chosenClaude).claude, isExecutable);
}

async function resolveBinary(name: BinaryName, searched: string[], isExecutable: ExecutableCheck): Promise<BinaryView> {
  for (const candidate of searched) {
    if (await isExecutable(candidate)) return { name, path: candidate, searched };
  }
  return { name, path: null, searched };
}

export function binaryPath(binaries: readonly BinaryView[], name: BinaryName): string | null {
  return binaries.find((binary) => binary.name === name)?.path ?? null;
}

export function binaryDirs(binaries: readonly BinaryView[]): string[] {
  const order: BinaryName[] = ['node', 'claude', 'keel'];
  return order.flatMap((name) => {
    const found = binaryPath(binaries, name);
    return found === null ? [] : [path.dirname(found)];
  });
}
