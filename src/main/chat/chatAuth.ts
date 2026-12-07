import type { AccountInfo, SDKAssistantMessageError } from '@anthropic-ai/claude-agent-sdk';
import type { AuthKind, ChatAuth } from '../../shared/auth.ts';

const KEY_SOURCES: ReadonlySet<string> = new Set(['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key']);
const LEGACY_KEY_SOURCES: ReadonlySet<string> = new Set(['user', 'project', 'org', 'temporary', 'oauth']);
const SIGN_IN_PROVIDERS: ReadonlySet<string> = new Set(['firstParty', 'gateway']);
const AUTH_ERRORS: ReadonlySet<SDKAssistantMessageError> = new Set(['authentication_failed']);

export function isAuthError(error: SDKAssistantMessageError | undefined): boolean {
  return error !== undefined && AUTH_ERRORS.has(error);
}

export function authKind(account: AccountInfo, initKeySource: string | null): AuthKind {
  if (account.apiProvider !== undefined && !SIGN_IN_PROVIDERS.has(account.apiProvider)) return 'provider';
  if (present(account.subscriptionType) || present(account.tokenSource)) return 'account';
  if ([account.apiKeySource, initKeySource].some((source) => source != null && KEY_SOURCES.has(source))) return 'key';
  return 'none';
}

export function chatAuth(account: AccountInfo, initKeySource: string | null): ChatAuth {
  return {
    kind: authKind(account, initKeySource),
    apiKeySource: initKeySource ?? account.apiKeySource ?? null,
    subscriptionType: account.subscriptionType ?? null,
    apiProvider: account.apiProvider ?? null,
    tokenSource: account.tokenSource ?? null,
    email: account.email ?? null,
  };
}

export function unreadAuth(initKeySource: string | null): ChatAuth {
  return { kind: 'unread', apiKeySource: initKeySource, subscriptionType: null, apiProvider: null, tokenSource: null, email: null };
}

export function authLogFields(auth: ChatAuth): Record<string, unknown> {
  return {
    kind: auth.kind,
    apiKeySource: auth.apiKeySource,
    legacyKeySource: auth.apiKeySource !== null && LEGACY_KEY_SOURCES.has(auth.apiKeySource),
    subscriptionType: auth.subscriptionType,
    apiProvider: auth.apiProvider,
    tokenSource: auth.tokenSource,
  };
}

function present(value: string | undefined): boolean {
  return value !== undefined && value !== '' && value !== 'none';
}
