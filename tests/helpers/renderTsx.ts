import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformWithOxc } from 'vite';

const REPO = path.resolve(import.meta.dirname, '../..');
const BUILD_DIR = path.join(REPO, 'node_modules/.cache/binnacle-tests');

export async function importTsx<T>(relativeFile: string): Promise<T> {
  const file = path.join(REPO, relativeFile);
  const source = readFileSync(file, 'utf8');
  const { code } = await transformWithOxc(source, file, { lang: 'tsx', jsx: { runtime: 'automatic' } });
  const linked = code.replace(/(from\s+|import\s+)(['"])(\.{1,2}\/[^'"]+)\2/g, (_match, keyword: string, quote: string, specifier: string) => {
    return `${keyword}${quote}${pathToFileURL(path.resolve(path.dirname(file), specifier)).href}${quote}`;
  });
  mkdirSync(BUILD_DIR, { recursive: true });
  const built = path.join(BUILD_DIR, `${path.basename(file, '.tsx')}-${createHash('sha256').update(linked).digest('hex').slice(0, 12)}.mjs`);
  writeFileSync(built, linked);
  return (await import(pathToFileURL(built).href)) as T;
}
