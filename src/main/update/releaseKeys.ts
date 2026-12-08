import path from 'node:path';
import { isAllowedUrl } from './download.ts';
import { BUNDLE_OPENER } from './installHelper.ts';

export const RELEASE_KEYS: readonly string[] = [];

export const RELEASE_FEED = 'https://github.com/flareshin/binnacle/releases';

const SMOKE_FEED_PREFIX = 'http://127.0.0.1:';
const RELEASE_KEY_TEXT = /^[A-Za-z0-9+/]{43}=$/;

export interface UpdateOverrides {
  feedBase: string;
  releaseKeys: readonly string[];
  opener: string;
  allowLoopbackHttp: boolean;
}

export function updateOverrides(smokeBuild: boolean, env: NodeJS.ProcessEnv): UpdateOverrides {
  const fixed: UpdateOverrides = { feedBase: RELEASE_FEED, releaseKeys: RELEASE_KEYS, opener: BUNDLE_OPENER, allowLoopbackHttp: false };
  if (!smokeBuild) return fixed;
  const feed = env.BINNACLE_SMOKE_UPDATE_FEED;
  const key = env.BINNACLE_SMOKE_UPDATE_KEY;
  const opener = env.BINNACLE_SMOKE_UPDATE_OPENER;
  const loopbackFeed = feed !== undefined && feed.startsWith(SMOKE_FEED_PREFIX) && isAllowedUrl(feed, true);
  return {
    feedBase: loopbackFeed ? feed : fixed.feedBase,
    releaseKeys: key !== undefined && RELEASE_KEY_TEXT.test(key) ? [key] : fixed.releaseKeys,
    opener: opener !== undefined && path.isAbsolute(opener) ? opener : fixed.opener,
    allowLoopbackHttp: loopbackFeed,
  };
}
