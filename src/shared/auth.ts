export const NOT_SIGNED_IN_TEXT = 'Not signed in to Claude. In Terminal.app run `claude`, then `/login`.';

export type AuthKind = 'account' | 'key' | 'provider' | 'none' | 'unread';

export interface ChatAuth {
  kind: AuthKind;
  apiKeySource: string | null;
  subscriptionType: string | null;
  apiProvider: string | null;
  tokenSource: string | null;
  email: string | null;
}

const WARNED_KEY_SOURCES: Readonly<Record<string, string>> = {
  ANTHROPIC_API_KEY: 'the ANTHROPIC_API_KEY environment variable',
  apiKeyHelper: 'the apiKeyHelper command in settings',
};

const KEY_LABELS: Readonly<Record<string, string>> = {
  '/login managed key': 'Console key',
  ANTHROPIC_API_KEY: 'ANTHROPIC_API_KEY',
  apiKeyHelper: 'apiKeyHelper',
};

export interface AuthChipView {
  text: string;
  warning: string | null;
}

export function warnedKeySource(...sources: ReadonlyArray<string | null | undefined>): string | null {
  return sources.find((source): source is string => source != null && Object.hasOwn(WARNED_KEY_SOURCES, source)) ?? null;
}

export function authFailedText(apiKeySource: string | null): string {
  const source = warnedKeySource(apiKeySource);
  if (source === null) return NOT_SIGNED_IN_TEXT;
  return `Claude rejected the API key from ${WARNED_KEY_SOURCES[source]}. Fix or remove that source; signing in to Claude does not replace it.`;
}

export function authChipView(auth: ChatAuth): AuthChipView {
  const warnedSource = warnedKeySource(auth.apiKeySource);
  const warning = warnedSource === null ? null : `Requests use an API key from ${WARNED_KEY_SOURCES[warnedSource]}, not your Claude sign-in.`;
  switch (auth.kind) {
    case 'none':
      if (warnedSource !== null) return { text: `claude: key rejected · ${warnedSource}`, warning: authFailedText(warnedSource) };
      return { text: 'claude: not signed in', warning: NOT_SIGNED_IN_TEXT };
    case 'unread':
      return { text: 'claude: account not read', warning };
    case 'provider':
      return { text: `claude: ${auth.apiProvider}`, warning };
    case 'key':
      return { text: `claude: ${KEY_LABELS[auth.apiKeySource ?? ''] ?? 'API key'}`, warning };
    case 'account': {
      const plan = auth.subscriptionType ?? 'signed in';
      const provider = auth.apiProvider !== null && auth.apiProvider !== 'firstParty' ? ` · ${auth.apiProvider}` : '';
      const source = warnedSource === null ? '' : ` · ${warnedSource}`;
      return { text: `claude: ${plan}${provider}${source}`, warning };
    }
  }
}
