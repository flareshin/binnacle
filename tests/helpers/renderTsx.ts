import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformWithOxc } from 'vite';

const REPO = path.resolve(import.meta.dirname, '../..');
const BUILD_DIR = path.join(REPO, 'node_modules/.cache/binnacle-tests');
const RELATIVE_IMPORT = /(from\s+|import\s+)(['"])(\.{1,2}\/[^'"]+)\2/g;

export async function importTsx<T>(relativeFile: string): Promise<T> {
  const built = await buildTsx(path.join(REPO, relativeFile));
  return (await import(pathToFileURL(built).href)) as T;
}

async function buildTsx(file: string): Promise<string> {
  const source = readFileSync(file, 'utf8');
  const { code } = await transformWithOxc(source, file, { lang: 'tsx', jsx: { runtime: 'automatic' } });
  const targets = new Map<string, string>();
  for (const [, , , specifier] of code.matchAll(RELATIVE_IMPORT)) {
    const target = path.resolve(path.dirname(file), specifier!);
    if (!targets.has(specifier!)) targets.set(specifier!, target.endsWith('.tsx') ? await buildTsx(target) : target);
  }
  const linked = code.replace(RELATIVE_IMPORT, (_match, keyword: string, quote: string, specifier: string) => {
    return `${keyword}${quote}${pathToFileURL(targets.get(specifier)!).href}${quote}`;
  });
  mkdirSync(BUILD_DIR, { recursive: true });
  const built = path.join(BUILD_DIR, `${path.basename(file, '.tsx')}-${createHash('sha256').update(linked).digest('hex').slice(0, 12)}.mjs`);
  const unfinished = `${built}.${process.pid}-${randomUUID()}.tmp`;
  writeFileSync(unfinished, linked);
  renameSync(unfinished, built);
  return built;
}
