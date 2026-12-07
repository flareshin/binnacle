import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'binnacle';
export const APP_INDEX_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

export interface AppAsset {
  file: string;
  contentType: string;
}

export function resolveAppAsset(rendererRoot: string, requestUrl: string): AppAsset | null {
  const url = URL.parse(requestUrl);
  if (url === null || url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null;
  let relative: string;
  try {
    relative = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (relative.includes('\0') || relative.includes('\\')) return null;
  const file = path.resolve(rendererRoot, `.${path.posix.normalize(relative)}`);
  const inside = path.relative(rendererRoot, file);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()];
  return contentType === undefined ? null : { file, contentType };
}

export function isAppIndexUrl(value: string | undefined): boolean {
  const url = URL.parse(value ?? '');
  return url !== null && url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST && url.pathname === '/index.html' && url.search === '' && url.username === '' && url.port === '';
}
