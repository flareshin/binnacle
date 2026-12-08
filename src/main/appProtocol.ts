import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'binnacle';
export const APP_INDEX_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;
export const WORKER_SCRIPT_DIRECTORY = 'assets/workers';
export const WORKER_SCRIPT_CSP = "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'";

const ASSET_PATH = /^[A-Za-z0-9._\-/]+$/;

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
  if (!ASSET_PATH.test(relative)) return null;
  const file = path.resolve(rendererRoot, `.${path.posix.normalize(relative)}`);
  const inside = path.relative(rendererRoot, file);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()];
  return contentType === undefined ? null : { file, contentType };
}

export function appAssetHeaders(rendererRoot: string, asset: AppAsset): Record<string, string> {
  const directory = path.dirname(path.relative(rendererRoot, asset.file)).split(path.sep).join('/').toLowerCase();
  if (directory !== WORKER_SCRIPT_DIRECTORY) return { 'content-type': asset.contentType };
  return { 'content-type': asset.contentType, 'content-security-policy': WORKER_SCRIPT_CSP };
}

export function isAppIndexUrl(value: string | undefined): boolean {
  const url = URL.parse(value ?? '');
  return url !== null && url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST && url.pathname === '/index.html' && url.search === '' && url.username === '' && url.port === '';
}
